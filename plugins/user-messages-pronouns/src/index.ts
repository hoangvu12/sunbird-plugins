// @description Shows pronouns next to names in chat, a port of Vencord's UserMessagesPronouns
// @version 1.0.0
// @author ported from Vencord (Tyman, TheKodeToad, Ven, Elvyra)

import { expose } from "../../../lib/expose";

// Vencord reads the profiles Discord has already loaded and draws "• pronouns" after the
// timestamp. This draws them as muted header decoration text after the author's name, from, in
// order: what it has stored, Phoenix's own cached profiles, profiles Phoenix fetches itself, and
// (unless turned off) a slow queue of its own `GET /users/:id/profile` requests. The header
// knows the author but not the server, so these are global pronouns, never server ones.
//
// Request limits: one at a time, at least 3 s apart, at most 60 an hour, newest authors first,
// a queue of at most 40, and a pause after a 429 or a failure. Answers, empty ones too, are kept
// a day in storage. QuickJS has no timers, so the queue moves when headers are drawn or gateway
// events arrive.

const settings = phoenix.settings.define({
  pronounsFormat: {
    type: "select",
    title: "Format",
    options: [
      { value: "LOWERCASE", label: "Lowercase" },
      { value: "CAPITALIZED", label: "As written" },
    ],
    default: "LOWERCASE",
    onChange: () => remover?.update?.(),
  },
  showSelf: {
    type: "switch",
    title: "Show my own pronouns",
    default: true,
    onChange: () => remover?.update?.(),
  },
  fetchProfiles: {
    type: "switch",
    title: "Fetch missing profiles",
    description:
      "Ask Discord, slowly, for the profiles of authors Phoenix has not loaded. Off shows only profiles Phoenix fetched itself",
    default: true,
  },
});

/// Discord's muted text color, which Vencord's timestamp class gives the pronouns.
const MUTED = 0xff949ba4;
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const SPACING_MS = 3000;
const HOURLY_CAP = 60;
const QUEUE_CAP = 40;
const STORED_CAP = 3000;
const STORAGE_KEY = "pronouns";

/// A user's pronouns as last seen, `p` empty when they have none, `t` when it was seen.
interface Entry {
  p: string;
  t: number;
}

const known = new Map<string, Entry>(Object.entries(phoenix.storage.get<Record<string, Entry>>(STORAGE_KEY) ?? {}));
/// Users already looked up in Phoenix's cache this session.
const checked = new Set<string>();
/// Bots and system users, which have no pronouns to fetch.
const skipped = new Set<string>();
const queue: string[] = [];
const inFlight = new Set<string>();
const sentAt: number[] = [];
let pausedUntil = 0;
let me: string | null = null;
let remover: Phoenix.Remover | undefined;

void phoenix.discord
  .me()
  .then((user) => (me = user?.id ?? null))
  .catch(() => {});

/// Trimmed to one line, lowercased unless asked otherwise, as Vencord formats them.
function formatPronouns(raw: string | null | undefined, format: string = settings.pronounsFormat): string | null {
  const pronouns = raw?.trim().replace(/\n+/g, "");
  if (!pronouns) return null;
  return format === "LOWERCASE" ? pronouns.toLowerCase() : pronouns;
}

let dirty = false;
function save() {
  if (!dirty) return;
  dirty = false;
  if (known.size > STORED_CAP) {
    const oldest = [...known].sort((a, b) => a[1].t - b[1].t).slice(0, known.size - STORED_CAP);
    for (const [id] of oldest) known.delete(id);
  }
  phoenix.storage.set(STORAGE_KEY, Object.fromEntries(known));
}

function learn(userId: string, pronouns: string | null | undefined) {
  const p = pronouns?.trim() ?? "";
  const before = known.get(userId);
  known.set(userId, { p, t: Date.now() });
  dirty = true;
  if (before?.p !== p) remover?.update?.(userId);
}

interface Profile {
  user_profile?: { pronouns?: string | null };
}

/// The pronouns in a profile, `undefined` when it has no `user_profile` to tell.
const profilePronouns = (profile: Profile | null | undefined) =>
  profile?.user_profile ? (profile.user_profile.pronouns ?? "") : undefined;

function parse<T>(res: { text(): string }): T | null {
  try {
    return JSON.parse(res.text()) as T;
  } catch {
    return null;
  }
}

// Profiles Phoenix fetches itself, like when a popout opens.
phoenix.discord.onResponse({ method: "GET", pathPrefix: "/users/", pathSuffix: "/profile" }, (res) => {
  if (res.status !== 200) return;
  const match = /^\/users\/(\d+)\/profile/.exec(res.path);
  if (!match) return;
  const pronouns = profilePronouns(res.json<Profile>());
  if (pronouns === undefined) return;
  learn(match[1], pronouns);
  save();
});

/// Phoenix keeps the last few profiles it opened in its cache, keyed `[user, guild]`; the global
/// one wins.
async function fromPhoenix(userId: string): Promise<{ found: boolean; pronouns: string; bot: boolean }> {
  const [profile] = await phoenix.stores.sql<{ pronouns: string | null; has: number | null }>(
    `SELECT json_extract(p.value, '$.value.user_profile.pronouns') AS pronouns,
            json_type(p.value, '$.value.user_profile') IS NOT NULL AS has
       FROM meta, json_each(meta.v, '$.profiles') p
      WHERE meta.k = 'domain.profiles' AND json_extract(p.value, '$.key[0]') = ?
      ORDER BY json_extract(p.value, '$.key[1]') IS NULL DESC LIMIT 1`,
    userId,
  );
  const [user] = await phoenix.stores.sql<{ bot: number | null; system: number | null }>(
    `SELECT json_extract(v, '$.bot') AS bot, json_extract(v, '$.system') AS system FROM users WHERE k = ?`,
    userId.padStart(20, "0"),
  );
  return { found: !!profile?.has, pronouns: profile?.pronouns ?? "", bot: !!(user?.bot || user?.system) };
}

function enqueue(userId: string) {
  if (inFlight.has(userId) || skipped.has(userId)) return;
  const at = queue.indexOf(userId);
  if (at >= 0) queue.splice(at, 1);
  queue.push(userId);
  if (queue.length > QUEUE_CAP) queue.shift();
}

/// Whether a request may go out at `now`, given when earlier ones went out, oldest first.
function mayRequest(now: number, sent: readonly number[], paused: number): boolean {
  if (now < paused) return false;
  if (sent.filter((t) => now - t < HOUR).length >= HOURLY_CAP) return false;
  const last = sent[sent.length - 1];
  return last === undefined || now - last >= SPACING_MS;
}

/// Sends the next queued profile request when the limits allow.
function pump() {
  save();
  if (!settings.fetchProfiles || inFlight.size > 0) return;
  const now = Date.now();
  while (sentAt.length && now - sentAt[0] >= HOUR) sentAt.shift();
  if (!mayRequest(now, sentAt, pausedUntil)) return;
  let userId: string | undefined;
  while ((userId = queue.pop())) {
    const entry = known.get(userId);
    if (!entry || now - entry.t >= DAY) break;
  }
  if (!userId) return;
  const id = userId;
  inFlight.add(id);
  sentAt.push(now);
  phoenix.discord
    .get(`/users/${id}/profile?with_mutual_guilds=false&with_mutual_friends=false&with_mutual_friends_count=false`)
    .then((res) => {
      if (res.status === 429) {
        const wait = (parse<{ retry_after?: number }>(res)?.retry_after ?? 60) * 1000;
        pausedUntil = Date.now() + Math.max(wait, 30_000);
        queue.push(id);
        return;
      }
      // 403 and 404 leave nothing to read; the next day may try again.
      learn(id, res.ok ? profilePronouns(parse<Profile>(res)) : "");
    })
    .catch((error) => {
      pausedUntil = Date.now() + 60_000;
      phoenix.log.warn("fetching a profile failed", error);
    })
    .finally(() => {
      inFlight.delete(id);
      save();
    });
}

/// Pronouns to draw for `userId` now, looking them up when unknown or a day old.
function lookup(userId: string): string | null {
  const entry = known.get(userId);
  if (entry && Date.now() - entry.t < DAY) return entry.p;
  if (!checked.has(userId)) {
    checked.add(userId);
    fromPhoenix(userId)
      .then(({ found, pronouns, bot }) => {
        if (bot) skipped.add(userId);
        else if (found) learn(userId, pronouns);
        else enqueue(userId);
        pump();
      })
      .catch((error) => phoenix.log.warn("reading a profile from the cache failed", error));
  } else {
    enqueue(userId);
  }
  return entry?.p ?? null;
}

const add = phoenix.ui.addMessageHeaderDecoration;
if (add) {
  remover = add({
    render({ userId }) {
      if (!settings.showSelf && userId === me) return null;
      const text = formatPronouns(lookup(userId));
      pump();
      return text ? { spans: [{ text: `• ${text}`, color: MUTED }] } : null;
    },
  });
} else {
  phoenix.log.warn("this runtime has no message header decorations");
}

// Gateway traffic moves the queue on, as nothing else can.
for (const sig of [phoenix.gateway.messageCreate, phoenix.gateway.typingStart, phoenix.gateway["messageAck"]]) {
  if (sig) phoenix.on(sig as Phoenix.Sig<unknown>, pump);
}
phoenix.onUnload(save);

expose("user-messages-pronouns", {
  formatPronouns,
  mayRequest,
  profilePronouns,
  fromPhoenix,
  state: () => ({ known: known.size, queue: [...queue], inFlight: [...inFlight], sent: sentAt.length, pausedUntil }),
});
