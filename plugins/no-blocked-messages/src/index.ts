// @description Hides messages from blocked and ignored users, a port of Vencord's NoBlockedMessages
// @version 1.0.0
// @author ported from Vencord (rushii, Samu, jamesbt365)

import { expose } from "../../../lib/expose";

// Vencord removes the "N blocked messages" bar from the chat. Phoenix has no hook in its message
// list, so this drops new messages from blocked users before Phoenix sees them, which also keeps
// them from marking the channel unread, like Vencord's "ignore messages" option.
const settings = phoenix.settings.define({
  applyToIgnoredUsers: {
    type: "switch",
    title: "Also hide ignored users",
    default: true,
  },
  history: {
    type: "switch",
    title: "Also hide them in older messages",
    description:
      "Filters message history as it loads. A page that comes back short can make Discord stop loading older messages, so this is off by default.",
    default: false,
  },
});

const BLOCKED = 2;

interface Relationship {
  id: string;
  type: number;
  user_ignored?: boolean;
}

const blocked = new Set<string>();
const ignored = new Set<string>();

function track(relationship: Relationship) {
  if (relationship.type === BLOCKED) blocked.add(relationship.id);
  else blocked.delete(relationship.id);
  if (relationship.user_ignored) ignored.add(relationship.id);
  else ignored.delete(relationship.id);
}

function hidden(authorId: string | undefined, options = settings): boolean {
  if (!authorId) return false;
  return blocked.has(authorId) || (options.applyToIgnoredUsers && ignored.has(authorId));
}

/// `messages` without the hidden authors' messages, or null when none are hidden.
function filter<M extends { author?: { id: string } }>(messages: M[]): M[] | null {
  const kept = messages.filter((message) => !hidden(message.author?.id));
  return kept.length === messages.length ? null : kept;
}

// Phoenix's cache keeps blocks but not ignores, so ask Discord for both once it is reachable.
void phoenix.stores
  .sql<{ id: string }>(`SELECT json_extract(v, '$.id') AS id FROM relationships WHERE json_extract(v, '$.type') = ?`, BLOCKED)
  .then((rows) => rows.forEach((row) => row.id && blocked.add(row.id)))
  .catch((error) => phoenix.log.warn("reading relationships from the cache failed", error));

function refresh() {
  phoenix.discord
    .get("/users/@me/relationships")
    .then((res) => {
      if (res.ok) res.json<Relationship[]>().forEach(track);
    })
    .catch(() => {});
}
refresh();

const gateway = phoenix.gateway;
interface FullReady extends Phoenix.Ready {
  relationships?: Relationship[];
}
if (gateway.ready) {
  phoenix.on(gateway.ready, (ready: FullReady) => {
    blocked.clear();
    ignored.clear();
    (ready.relationships ?? []).forEach(track);
  });
}
for (const name of ["relationshipAdd", "relationshipUpdate"]) {
  const sig = gateway[name] as Phoenix.Sig<Relationship> | undefined;
  if (sig) phoenix.on(sig, track);
}
const relationshipRemove = gateway["relationshipRemove"] as Phoenix.Sig<Relationship> | undefined;
if (relationshipRemove) phoenix.on(relationshipRemove, ({ id }) => track({ id, type: 0 }));

const drop = (message: Phoenix.GatewayMessage) => (hidden(message.author?.id) ? false : undefined);
phoenix.hook(gateway.messageCreate, { before: drop });
phoenix.hook(gateway.messageUpdate, { before: drop });

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathSuffix: "/messages" }, (res) => {
  if (!settings.history || res.status !== 200) return;
  const messages = res.json<Phoenix.Message[]>();
  if (!Array.isArray(messages)) return;
  const kept = filter(messages);
  return kept ? { body: kept } : undefined;
});

expose("no-blocked-messages", {
  hidden,
  filter,
  blocked: () => [...blocked],
  ignored: () => [...ignored],
});
