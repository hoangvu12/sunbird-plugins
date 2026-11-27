// @description Resolves mentions that show as "@unknown-user", a port of Vencord's ValidUser
// @version 1.0.0
// @author ported from Vencord (Ven, Dolfies)

import { expose } from "../../../lib/expose";

// Phoenix draws `<@id>` as "@unknown-user" when it knows no user for the id, and never fetches
// one itself. Vencord fetches the user on hover; there is no hover here, so this adds the missing
// users to each message's `mentions[]` before Phoenix reads it: from what it has seen, else from
// Phoenix's `users` cache, else from `GET /users/:id`. It covers message lists (history, search,
// pins) through `onResponse`, and gateway creates and edits, whose hooks cannot wait, so a miss
// there is looked up for the next payload. Replied-to messages and forwards are covered too.
//
// Your own id is never added, so a mention inside a code block cannot turn into a ping, and code
// blocks are skipped since Discord does not resolve mentions in them.
//
// Request limits: at most `BURST` in any `BURST_WINDOW`, `HOURLY_CAP` an hour, and a pause after
// a 429 or a failure. Each id is asked for once per session; a 404 is remembered as unknown.

const BURST = 3;
const BURST_WINDOW = 10_000;
const HOUR = 60 * 60 * 1000;
const HOURLY_CAP = 60;
const KNOWN_CAP = 5000;

type Msg = Phoenix.Message;
type User = Phoenix.User;

/// A user, or `false` when Discord has none for the id.
const known = new Map<string, User | false>();
/// Ids already looked up in Phoenix's cache this session.
const checked = new Set<string>();
const inFlight = new Map<string, Promise<void>>();
const sentAt: number[] = [];
let pausedUntil = 0;
let me: string | null = null;

void phoenix.discord
  .me()
  .then((user) => (me = user?.id ?? null))
  .catch(() => {});

function remember(id: string, value: User | false) {
  known.delete(id);
  known.set(id, value);
  if (known.size > KNOWN_CAP) known.delete(known.keys().next().value as string);
}

/// The user ids mentioned in `content` outside code, in order, without repeats.
function mentionedIds(content: string | undefined | null): string[] {
  if (!content || !content.includes("<@")) return [];
  const prose = content.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const ids = new Set<string>();
  for (const match of prose.matchAll(/<@!?(\d{15,21})>/g)) ids.add(match[1]);
  return [...ids];
}

/// `message`, its replied-to message and its forwarded snapshots: every message object whose
/// content Phoenix draws.
function drawn(message: Msg): Pick<Msg, "content" | "mentions">[] {
  const out: Pick<Msg, "content" | "mentions">[] = [message];
  if (message.referenced_message) out.push(message.referenced_message);
  for (const snapshot of message.message_snapshots ?? []) {
    if (snapshot?.message) out.push(snapshot.message as Pick<Msg, "content" | "mentions">);
  }
  return out;
}

/// Ids mentioned in `messages` that their `mentions[]` lacks, skipping `self`.
function missingIds(messages: Msg[], self: string | null): string[] {
  const ids = new Set<string>();
  for (const message of messages) {
    for (const part of drawn(message)) {
      const listed = new Set((part.mentions ?? []).map((user) => user?.id));
      for (const id of mentionedIds(part.content)) if (id !== self && !listed.has(id)) ids.add(id);
    }
  }
  return [...ids];
}

/// Adds every known missing user to the `mentions[]` of `messages`. Returns how many it added.
function fill(messages: Msg[], lookup: (id: string) => User | false | undefined, self: string | null): number {
  let added = 0;
  for (const message of messages) {
    for (const part of drawn(message)) {
      const ids = mentionedIds(part.content);
      if (!ids.length) continue;
      const listed = new Set((part.mentions ?? []).map((user) => user?.id));
      for (const id of ids) {
        if (id === self || listed.has(id)) continue;
        const user = lookup(id);
        if (!user) continue;
        (part.mentions ??= []).push(user);
        listed.add(id);
        added++;
      }
    }
  }
  return added;
}

/// The message objects in a reply to any message route: lists, search results and pins.
function messagesIn(body: unknown): Msg[] {
  const out: Msg[] = [];
  const isMessage = (value: unknown): value is Msg =>
    typeof value === "object" && value !== null && "id" in value && "content" in value && "author" in value;
  const visit = (value: unknown, depth: number) => {
    if (depth > 4 || typeof value !== "object" || value === null) return;
    if (isMessage(value)) {
      out.push(value);
      return;
    }
    const children = Array.isArray(value)
      ? value
      : [(value as { messages?: unknown }).messages, (value as { items?: unknown }).items, (value as { message?: unknown }).message];
    for (const child of children) visit(child, depth + 1);
  };
  visit(body, 0);
  return out;
}

/// Whether a request may go out at `now`, given when earlier ones went out.
function mayRequest(now: number, sent: readonly number[], paused: number): boolean {
  if (now < paused) return false;
  if (sent.filter((t) => now - t < HOUR).length >= HOURLY_CAP) return false;
  return sent.filter((t) => now - t < BURST_WINDOW).length < BURST;
}

/// Looks `ids` up in Phoenix's `users` cache, once per id per session.
async function fromPhoenix(ids: string[]) {
  const fresh = ids.filter((id) => !known.has(id) && !checked.has(id));
  if (!fresh.length) return;
  for (const id of fresh) checked.add(id);
  const rows = await phoenix.stores.sql<{ v: string }>(
    `SELECT CAST(v AS TEXT) AS v FROM users WHERE k IN (${fresh.map(() => "?").join(", ")})`,
    ...fresh.map((id) => id.padStart(20, "0")),
  );
  for (const row of rows) {
    try {
      const user = JSON.parse(row.v) as User;
      if (user?.id) remember(user.id, user);
    } catch {}
  }
}

/// Fetches `id` from Discord, when the limits allow. Resolves once the answer is kept.
function fetchUser(id: string): Promise<void> | null {
  const pending = inFlight.get(id);
  if (pending) return pending;
  const now = Date.now();
  while (sentAt.length && now - sentAt[0] >= HOUR) sentAt.shift();
  if (!mayRequest(now, sentAt, pausedUntil)) return null;
  sentAt.push(now);
  const request = phoenix.discord
    .get(`/users/${id}`)
    .then((res) => {
      if (res.status === 429) {
        let wait = 60;
        try {
          wait = (JSON.parse(res.text()) as { retry_after?: number }).retry_after ?? 60;
        } catch {}
        pausedUntil = Date.now() + Math.max(wait * 1000, 30_000);
      } else if (res.ok) {
        const user = res.json<User>();
        if (user?.id === id) remember(id, user);
      } else if (res.status === 404) {
        remember(id, false);
      }
    })
    .catch((error) => {
      pausedUntil = Date.now() + 60_000;
      phoenix.log.warn("fetching a mentioned user failed", error);
    })
    .finally(() => inFlight.delete(id));
  inFlight.set(id, request);
  return request;
}

/// Looks up `ids` in the cache, then fetches what is still unknown, as far as the limits allow.
async function resolve(ids: string[]) {
  await fromPhoenix(ids);
  const waits = ids
    .filter((id) => !known.has(id))
    .map(fetchUser)
    .filter((wait): wait is Promise<void> => wait !== null);
  await Promise.all(waits);
}

const lookup = (id: string) => known.get(id);

const rewrite = async (res: Phoenix.InterceptedResponse) => {
  if (res.status !== 200 || !res.body.includes("<@")) return;
  const body = res.json();
  const messages = messagesIn(body);
  const missing = missingIds(messages, me);
  if (!missing.length) return;
  await resolve(missing);
  return fill(messages, lookup, me) ? { body: body as object } : undefined;
};
phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathIncludes: "/messages" }, rewrite);
phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathSuffix: "/pins" }, rewrite);
phoenix.discord.onResponse({ method: "GET", pathPrefix: "/guilds/", pathIncludes: "/messages/search" }, rewrite);

// Gateway hooks cannot wait: fill from what is known and look up the rest for later payloads.
for (const sig of [phoenix.gateway.messageCreate, phoenix.gateway.messageUpdate]) {
  if (!sig) continue;
  phoenix.hook(sig, {
    before(message) {
      if (!message?.content?.includes("<@") && !message?.referenced_message && !message?.message_snapshots) return;
      const missing = missingIds([message], me);
      if (!missing.length) return;
      fill([message], lookup, me);
      const unknown = missing.filter((id) => !known.has(id));
      if (unknown.length) resolve(unknown).catch((error) => phoenix.log.warn("looking up mentioned users failed", error));
    },
  });
}

expose("valid-user", {
  mentionedIds,
  missingIds,
  fill,
  messagesIn,
  mayRequest,
  state: () => ({ known: known.size, checked: checked.size, inFlight: [...inFlight.keys()], sent: sentAt.length, pausedUntil }),
});
