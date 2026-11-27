// @description Shows how much longer a member's timeout lasts next to their name in chat, a port of Vencord's ShowTimeoutDuration
// @version 1.1.0
// @author ported from Vencord (Ven, Sqaaakoi)

import { expose } from "../../../lib/expose";

// Vencord adds the countdown next to Discord's timeout icon. Phoenix has no hook there, so this
// draws it as header decoration text after the author's name, for the message's server. Runtimes
// whose header decorations don't pass `guildId` fall back to the server open in Phoenix, read from
// its `selected` cache entry: in a server, the timeout there shows; in a DM, none; when the open
// server is not known, any running timeout shows. Timeouts come from Phoenix's member cache and member updates.
// QuickJS has no timers, so the countdown moves when gateway events arrive or headers are drawn,
// at most once a second.

const settings = phoenix.settings.define({
  style: {
    type: "select",
    title: "Text",
    options: [
      { value: "remaining", label: "12m 5s timeout remaining" },
      { value: "short", label: "Timed out 12m 5s" },
    ],
    default: "remaining",
    onChange: () => redrawAll(),
  },
});

/// Discord's danger red, which Vencord colors the countdown with.
const RED = 0xfff23f43;
const DM = "dm";

const pad = (id: string) => id.padStart(20, "0");
const unpad = (id: string) => id.replace(/^0+/, "") || "0";

/// User id to guild id to the end of their timeout there, in ms.
const timeouts = new Map<string, Map<string, number>>();
/// The guild open in Phoenix, `"dm"` outside servers, `null` when unknown.
let focus: string | null = null;
/// What each drawn author last showed, keyed `<user> <server>`, to redraw only those whose text
/// changes. The server part is the one the header passed, or empty on older runtimes.
const shown = new Map<string, string | null>();
let remover: Phoenix.Remover | undefined;

/// `12m 5s`, with the two largest units from days down to seconds.
function formatRemaining(ms: number): string {
  const total = Math.max(1, Math.ceil(ms / 1000));
  const parts: [number, string][] = [
    [Math.floor(total / 86400), "d"],
    [Math.floor(total / 3600) % 24, "h"],
    [Math.floor(total / 60) % 60, "m"],
    [total % 60, "s"],
  ];
  const first = parts.findIndex(([n]) => n > 0);
  return parts
    .slice(first, first + 2)
    .filter(([n]) => n > 0)
    .map(([n, unit]) => `${n}${unit}`)
    .join(" ");
}

/// When the timeout of `userId` that applies ends, given the open guild, or null.
function activeUntil(
  byGuild: Map<string, number> | undefined,
  open: string | null,
  now = Date.now(),
): number | null {
  if (!byGuild || open === DM) return null;
  if (open) {
    const until = byGuild.get(open);
    return until && until > now ? until : null;
  }
  let latest: number | null = null;
  for (const until of byGuild.values()) if (until > now && (latest === null || until > latest)) latest = until;
  return latest;
}

function label(untilMs: number, style: string = settings.style, now = Date.now()): string {
  const left = formatRemaining(untilMs - now);
  return style === "short" ? `Timed out ${left}` : `${left} timeout remaining`;
}

/// `guild` is the header's server: a guild id, `null` in DMs, `undefined` when the runtime gives none.
function textFor(userId: string, guild?: string | null, now = Date.now()): string | null {
  const open = guild === undefined ? focus : (guild ?? DM);
  const until = activeUntil(timeouts.get(userId), open, now);
  return until === null ? null : label(until, settings.style, now);
}

function record(guildId: string | undefined, userId: string | undefined, until: unknown) {
  if (!guildId || !userId) return;
  const ms = typeof until === "string" ? Date.parse(until) : NaN;
  let byGuild = timeouts.get(userId);
  if (!(ms > Date.now())) {
    if (!byGuild?.delete(guildId)) return;
    if (byGuild.size === 0) timeouts.delete(userId);
  } else {
    if (!byGuild) timeouts.set(userId, (byGuild = new Map()));
    if (byGuild.get(guildId) === ms) return;
    byGuild.set(guildId, ms);
  }
  if (shown.has(userId)) remover?.update?.(userId);
}

interface MemberLike {
  user?: { id?: string };
  user_id?: string;
  communication_disabled_until?: string | null;
}

function readMember(guildId: string | undefined, member: MemberLike | null | undefined, userId?: string) {
  if (!member || !("communication_disabled_until" in member)) return;
  record(guildId, member.user?.id ?? member.user_id ?? userId, member.communication_disabled_until);
}

void phoenix.stores
  .sql<{ g: string; u: string; until: string }>(
    `SELECT substr(k, 1, 20) AS g, substr(k, 22) AS u,
            json_extract(v, '$.communication_disabled_until') AS until
       FROM members WHERE json_extract(v, '$.communication_disabled_until') IS NOT NULL`,
  )
  .then((rows) => {
    for (const row of rows) record(unpad(row.g), unpad(row.u), row.until);
  })
  .catch((error) => phoenix.log.warn("reading timeouts from the cache failed", error));

/// Reads which server Phoenix has open. `guild_id` null with a channel open is a DM.
async function readFocus(): Promise<string | null> {
  const [row] = await phoenix.stores.sql<{ g: string | null; c: string | null }>(
    `SELECT CAST(json_extract(v, '$.guild_id') AS TEXT) AS g,
            CAST(json_extract(v, '$.channel_id') AS TEXT) AS c
       FROM meta WHERE k = 'selected'`,
  );
  if (row?.g) return unpad(row.g);
  if (row?.c) return DM;
  return null;
}

let focusRead = 0;
let focusPending = false;
function refreshFocus(now: number) {
  if (focusPending || now - focusRead < 1500) return;
  focusPending = true;
  focusRead = now;
  readFocus()
    .then((next) => {
      if (next !== focus) {
        focus = next;
        redrawAll();
      }
    })
    .catch((error) => phoenix.log.warn("reading the open server failed", error))
    .finally(() => (focusPending = false));
}

function redrawAll() {
  shown.clear();
  remover?.update?.();
}

let lastTick = 0;
/// Moves the countdowns on, at most once a second.
function tick() {
  const now = Date.now();
  if (now - lastTick < 1000) return;
  lastTick = now;
  refreshFocus(now);
  for (const [key, was] of shown) {
    const [userId, guild] = key.split(" ");
    const g = guild === "" ? undefined : guild === DM ? null : guild;
    if (textFor(userId, g, now) !== was) remover?.update?.(userId);
  }
}

const add = phoenix.ui.addMessageHeaderDecoration;
if (add) {
  remover = add({
    render({ userId, guildId }) {
      if (shown.size > 2000) shown.clear();
      if (guildId === undefined) refreshFocus(Date.now());
      const text = textFor(userId, guildId);
      shown.set(`${userId} ${guildId === undefined ? "" : (guildId ?? DM)}`, text);
      return text ? { spans: [{ text, color: RED }] } : null;
    },
  });
} else {
  phoenix.log.warn("this runtime has no message header decorations");
}

const on = (sig: Phoenix.Sig<unknown> | undefined, fn: (payload: any) => void) =>
  sig && phoenix.on(sig, (payload) => {
    try {
      fn(payload);
    } finally {
      tick();
    }
  });
const { gateway } = phoenix;

on(gateway.guildMemberUpdate, (p) => readMember(p?.guild_id, p));
on(gateway.guildMemberAdd, (p) => readMember(p?.guild_id, p));
on(gateway.guildMemberRemove, (p) => record(p?.guild_id, p?.user?.id, null));
on(gateway.guildMembersChunk, (p) => (p?.members ?? []).forEach((m: MemberLike) => readMember(p.guild_id, m)));
on(gateway.guildMemberListUpdate, (p) => {
  for (const op of p?.ops ?? []) {
    for (const item of op.items ?? [op.item]) readMember(p.guild_id, item?.member);
  }
});
on(gateway.messageCreate, (m) => readMember(m?.guild_id, m?.member, m?.author?.id));
on(gateway.messageUpdate, (m) => readMember(m?.guild_id, m?.member, m?.author?.id));
// Only for moving the countdown on.
on(gateway.typingStart, () => {});
on(gateway.voiceStateUpdate, () => {});
on(gateway.messageReactionAdd, () => {});
on(gateway["messageAck"], () => {});

refreshFocus(Date.now());

expose("show-timeout-duration", {
  formatRemaining,
  activeUntil,
  label,
  state: () => ({
    focus,
    timeouts: Object.fromEntries([...timeouts].map(([u, g]) => [u, Object.fromEntries(g)])),
  }),
});
