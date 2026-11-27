// @description Loads replied-to messages that show "Message could not be loaded", a port of Vencord's ValidReply
// @version 1.0.0
// @author ported from Vencord (newwares)

import { expose } from "../../../lib/expose";

// Phoenix draws "Message could not be loaded" when a reply in a message list arrives without
// `referenced_message`, and never fetches it itself. Vencord fetches it on hover; there is no hover
// here, so this fills it in while the message list reply passes through `onResponse`: from what it
// has seen before, else from `GET /channels/:c/messages?around=<id>&limit=1`. A different message
// coming back means the original was deleted, which Discord marks with `referenced_message: null`.
//
// A reply hook has 4 s before Phoenix keeps the original reply, and QuickJS has no timers to cut
// a fetch short, so each list sends at most `PER_RESPONSE` fetches at once and waits for those
// only. Answers that land late are kept and fill the next list that holds the reply.
//
// Request limits: at most `PER_RESPONSE` per list, `HOURLY_CAP` an hour, and a pause after a 429
// or a failure. Each message is asked for once per session (a 403 or 404 is remembered too).

const PER_RESPONSE = 3;
const HOUR = 60 * 60 * 1000;
const HOURLY_CAP = 120;
const KNOWN_CAP = 3000;
const REPLY = 19;

type Msg = Phoenix.Message;

/// What is known of a message: the message, `null` when deleted, `false` when Discord would not
/// say (no access, or an empty channel).
type Known = Msg | null | false;

const known = new Map<string, Known>();
const inFlight = new Map<string, Promise<Known>>();
const sentAt: number[] = [];
let pausedUntil = 0;

function remember(id: string, value: Known) {
  known.delete(id);
  known.set(id, value);
  if (known.size > KNOWN_CAP) known.delete(known.keys().next().value as string);
}

/// The id and channel of the message `message` replies to, when its payload lacks it.
function missingReference(message: Msg): { id: string; channelId: string } | null {
  if (message.type !== REPLY || "referenced_message" in message) return null;
  const ref = message.message_reference;
  if (!ref?.message_id || (ref.type ?? 0) !== 0) return null;
  return { id: ref.message_id, channelId: ref.channel_id ?? message.channel_id };
}

/// Fills `referenced_message` in every reply of `messages` whose target is known. Returns how many
/// it filled and the references still missing.
function fill(
  messages: Msg[],
  lookup: (id: string) => Known | undefined,
): { filled: number; missing: { id: string; channelId: string }[] } {
  const missing: { id: string; channelId: string }[] = [];
  let filled = 0;
  for (const message of messages) {
    const ref = missingReference(message);
    if (!ref) continue;
    const value = lookup(ref.id);
    if (value === undefined) missing.push(ref);
    else if (value !== false) {
      message.referenced_message = value;
      filled++;
    }
  }
  return { filled, missing };
}

/// What a `?around=<id>&limit=1` answer says about `id`.
function judge(id: string, list: unknown): Known {
  if (!Array.isArray(list) || !list.length) return false;
  const first = list[0] as Msg;
  return first?.id === id ? first : null;
}

/// Whether a request may go out at `now`, given when earlier ones went out.
function mayRequest(now: number, sent: readonly number[], paused: number): boolean {
  if (now < paused) return false;
  return sent.filter((t) => now - t < HOUR).length < HOURLY_CAP;
}

function fetchReference(ref: { id: string; channelId: string }): Promise<Known> | null {
  const pending = inFlight.get(ref.id);
  if (pending) return pending;
  const now = Date.now();
  while (sentAt.length && now - sentAt[0] >= HOUR) sentAt.shift();
  if (!mayRequest(now, sentAt, pausedUntil)) return null;
  sentAt.push(now);
  const request = phoenix.discord
    .get(`/channels/${ref.channelId}/messages?around=${ref.id}&limit=1`)
    .then((res): Known => {
      if (res.status === 429) {
        let wait = 60;
        try {
          wait = (JSON.parse(res.text()) as { retry_after?: number }).retry_after ?? 60;
        } catch {}
        pausedUntil = Date.now() + Math.max(wait * 1000, 30_000);
        return false;
      }
      const value = res.ok ? judge(ref.id, res.json()) : false;
      remember(ref.id, value);
      return value;
    })
    .catch((error): Known => {
      pausedUntil = Date.now() + 60_000;
      phoenix.log.warn("fetching a replied-to message failed", error);
      return false;
    })
    .finally(() => inFlight.delete(ref.id));
  inFlight.set(ref.id, request);
  return request;
}

/// Keeps every message of a list, and the replies' targets, for later lists.
function learn(messages: Msg[]) {
  for (const message of messages) {
    if (message?.id) remember(message.id, message);
    const ref = message?.referenced_message;
    if (ref?.id) remember(ref.id, ref);
  }
}

const lookup = (id: string) => known.get(id);

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathSuffix: "/messages" }, async (res) => {
  if (res.status !== 200 || !res.body.includes('"message_reference"')) return;
  const messages = res.json<Msg[]>();
  if (!Array.isArray(messages)) return;
  let { filled, missing } = fill(messages, lookup);
  // Our own `around=<id>&limit=1` answers pass here too; they only teach, never fetch.
  const ours =
    (res.path.includes("around=") && /[?&]limit=1(&|$)/.test(res.path)) ||
    (messages.length === 1 && messages.some((m) => inFlight.has(m.id)));
  if (missing.length && !ours) {
    const ids = [...new Set(missing.map((ref) => ref.id))];
    const waits = ids
      .slice(0, PER_RESPONSE)
      .map((id) => fetchReference(missing.find((ref) => ref.id === id)!))
      .filter((wait): wait is Promise<Known> => wait !== null);
    if (waits.length) {
      await Promise.all(waits);
      filled += fill(messages, lookup).filled;
    }
  }
  learn(messages);
  return filled ? { body: messages } : undefined;
});

// Live messages carry their reference; keeping them saves fetches for replies to them later.
// Updates can be partial, so only creates are kept.
if (phoenix.gateway.messageCreate) phoenix.on(phoenix.gateway.messageCreate, (message) => learn([message]));

expose("valid-reply", {
  missingReference,
  fill,
  judge,
  mayRequest,
  state: () => ({ known: known.size, inFlight: [...inFlight.keys()], sent: sentAt.length, pausedUntil }),
});
