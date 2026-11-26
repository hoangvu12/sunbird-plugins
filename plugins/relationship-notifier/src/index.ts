// @description Notifies you when a friend, group chat or server removes you, a port of Vencord's RelationshipNotifier
// @version 1.0.0
// @author ported from Vencord (nick)

import { expose } from "../../../lib/expose";

const settings = phoenix.settings.define({
  offlineRemovals: {
    type: "switch",
    title: "Removals while offline",
    description: "On connecting, tell you about removals that happened while Discord was closed",
    default: true,
  },
  friends: { type: "switch", title: "Friend removals", default: true },
  friendRequestCancels: { type: "switch", title: "Cancelled friend requests", default: true },
  servers: { type: "switch", title: "Server removals", default: true },
  groups: { type: "switch", title: "Group DM removals", default: true },
});

const FRIEND = 1;
const INCOMING_REQUEST = 3;
const GROUP_DM = 3;
const DM_GUILD = "00000000000000000000";

/// What the account belonged to when last seen, kept in storage per account so the next
/// connection can tell what went away offline.
interface Snapshot {
  guilds: Record<string, string>;
  groups: Record<string, string>;
  /// User id to relationship type.
  relationships: Record<string, number>;
  /// Names for the users in `relationships`.
  users: Record<string, string>;
}

const empty = (): Snapshot => ({ guilds: {}, groups: {}, relationships: {}, users: {} });

/// The notices for what is in `old` and gone from `now`. Unavailable servers must already be
/// carried over into `now`.
function diff(old: Snapshot, now: Snapshot, options = settings): string[] {
  const notes: string[] = [];
  if (options.groups) {
    for (const [id, name] of Object.entries(old.groups)) {
      if (!(id in now.groups)) notes.push(`You are no longer in the group ${name}.`);
    }
  }
  if (options.servers) {
    for (const [id, name] of Object.entries(old.guilds)) {
      if (!(id in now.guilds)) notes.push(`You are no longer in the server ${name}.`);
    }
  }
  for (const [id, type] of Object.entries(old.relationships)) {
    const name = old.users[id] ?? now.users[id] ?? id;
    if (type === FRIEND && options.friends && now.relationships[id] !== FRIEND) {
      notes.push(`You are no longer friends with ${name}.`);
    } else if (type === INCOMING_REQUEST && options.friendRequestCancels && !(id in now.relationships)) {
      notes.push(`Friend request from ${name} has been revoked.`);
    }
  }
  return notes;
}

let state = empty();
let me: string | null = null;
const key = () => (me ? `snapshot-${me}` : null);
const save = () => {
  const k = key();
  if (k) phoenix.storage.set(k, state);
};

const notify = (body: string) => phoenix.ui.notify({ title: "Relationship Notifier", body });

const pad = (id: string) => id.padStart(20, "0");
const unpad = (id: string) => id.replace(/^0+/, "") || "0";

interface GroupRow {
  id: string;
  name: string | null;
  members: string | null;
}

async function fromCache(): Promise<Snapshot> {
  const snapshot = empty();
  const [guilds, groups, relationships] = await Promise.all([
    phoenix.stores.sql<{ id: string; name: string | null }>(
      `SELECT k AS id, json_extract(v, '$.properties.name') AS name FROM guilds`,
    ),
    phoenix.stores.sql<GroupRow>(
      `SELECT substr(c.k, 22) AS id, json_extract(c.v, '$.name') AS name,
              (SELECT group_concat(json_extract(u.v, '$.username'), ', ')
                 FROM json_each(json_extract(c.v, '$.recipient_ids')) r
                 JOIN users u ON u.k = substr('${DM_GUILD}' || r.value, -20)) AS members
         FROM channels c
        WHERE substr(c.k, 1, 20) = ? AND json_extract(c.v, '$.type') = ${GROUP_DM}`,
      DM_GUILD,
    ),
    phoenix.stores.sql<{ id: string; t: number; name: string | null }>(
      `SELECT json_extract(r.v, '$.id') AS id, json_extract(r.v, '$.type') AS t,
              json_extract(u.v, '$.username') AS name
         FROM relationships r LEFT JOIN users u ON u.k = substr('${DM_GUILD}' || json_extract(r.v, '$.id'), -20)`,
    ),
  ]);
  for (const g of guilds) snapshot.guilds[unpad(g.id)] = g.name ?? "an unnamed server";
  for (const g of groups) snapshot.groups[unpad(g.id)] = g.name || g.members || "an unnamed group";
  for (const r of relationships) {
    if (!r.id) continue;
    snapshot.relationships[r.id] = r.t;
    if (r.name) snapshot.users[r.id] = r.name;
  }
  return snapshot;
}

interface ReadyGuild {
  id: string;
  name?: string;
  properties?: { name?: string };
  unavailable?: boolean;
}

interface ReadyChannel {
  id: string;
  type: number;
  name?: string | null;
  recipient_ids?: string[];
  recipients?: Phoenix.User[];
}

interface ReadyRelationship {
  id: string;
  type: number;
  user?: Phoenix.User;
}

interface FullReady extends Phoenix.Ready {
  guilds?: ReadyGuild[];
  private_channels?: ReadyChannel[];
  relationships?: ReadyRelationship[];
  users?: Phoenix.User[];
}

const groupName = (channel: ReadyChannel, users: Record<string, string>) =>
  channel.name ||
  (channel.recipients?.map((user) => user.username) ??
    channel.recipient_ids?.map((id) => users[id]).filter(Boolean) ??
    []).join(", ") ||
  "an unnamed group";

function fromReady(ready: FullReady, previous: Snapshot): Snapshot {
  const snapshot = empty();
  const users: Record<string, string> = {};
  for (const user of ready.users ?? []) users[user.id] = user.username;
  for (const guild of ready.guilds ?? []) {
    const name = guild.properties?.name ?? guild.name ?? previous.guilds[guild.id];
    snapshot.guilds[guild.id] = name ?? "an unnamed server";
  }
  for (const channel of ready.private_channels ?? []) {
    if (channel.type === GROUP_DM) snapshot.groups[channel.id] = groupName(channel, users);
  }
  for (const relationship of ready.relationships ?? []) {
    snapshot.relationships[relationship.id] = relationship.type;
    const name = relationship.user?.username ?? users[relationship.id] ?? previous.users[relationship.id];
    if (name) snapshot.users[relationship.id] = name;
  }
  return snapshot;
}

let readySeen = false;

void phoenix.discord.me().then(async (user) => {
  me ??= user?.id ?? null;
  const cached = await fromCache().catch((error) => {
    phoenix.log.warn("reading the cache failed", error);
    return null;
  });
  // A READY that came first is newer than the cache.
  if (!cached || readySeen) return;
  state = cached;
  const k = key();
  if (k && phoenix.storage.get(k) === undefined) save();
});

if (phoenix.gateway.ready) {
  phoenix.on(phoenix.gateway.ready, (ready: FullReady) => {
    readySeen = true;
    me = ready.user?.id ?? me;
    const k = key();
    const old = k ? phoenix.storage.get<Snapshot>(k) : undefined;
    state = fromReady(ready, old ?? state);
    if (old && settings.offlineRemovals) diff(old, state).forEach(notify);
    save();
  });
}

// Ids the user removed or left themselves, so their gateway echo is not reported.
const manual = new Set<string>();
const segment = (path: string, index: number) => path.split("?")[0].split("/")[index];
const mark = (index: number) => (req: Phoenix.InterceptedRequest) => {
  const id = segment(req.path, index);
  if (id) manual.add(id);
};
// `/users/@me/relationships/:id`: a DELETE unfriends or cancels, a PUT blocks or accepts.
phoenix.discord.onRequest({ method: "DELETE", pathPrefix: "/users/@me/relationships/" }, mark(4));
phoenix.discord.onRequest({ method: "PUT", pathPrefix: "/users/@me/relationships/" }, mark(4));
phoenix.discord.onRequest({ method: "DELETE", pathPrefix: "/users/@me/guilds/" }, mark(4));
// Deleting a server you own: `DELETE /guilds/:id` or `POST /guilds/:id/delete`.
phoenix.discord.onRequest({ method: "DELETE", pathPrefix: "/guilds/" }, mark(2));
phoenix.discord.onRequest({ method: "POST", pathPrefix: "/guilds/", pathSuffix: "/delete" }, mark(2));
phoenix.discord.onRequest({ method: "DELETE", pathPrefix: "/channels/" }, mark(2));

const gateway = phoenix.gateway;
type Relationship = { id: string; type: number; user?: Phoenix.User };
const relationshipAdd = gateway["relationshipAdd"] as Phoenix.Sig<Relationship> | undefined;
const relationshipUpdate = gateway["relationshipUpdate"] as Phoenix.Sig<Relationship> | undefined;
const relationshipRemove = gateway["relationshipRemove"] as Phoenix.Sig<Relationship> | undefined;
const guildDelete = gateway["guildDelete"] as Phoenix.Sig<{ id: string; unavailable?: boolean }> | undefined;
const channelCreate = gateway["channelCreate"] as Phoenix.Sig<ReadyChannel> | undefined;
const channelDelete = gateway["channelDelete"] as Phoenix.Sig<ReadyChannel> | undefined;

for (const sig of [relationshipAdd, relationshipUpdate]) {
  if (!sig) continue;
  phoenix.on(sig, (relationship) => {
    state.relationships[relationship.id] = relationship.type;
    if (relationship.user?.username) state.users[relationship.id] = relationship.user.username;
    save();
  });
}

async function userName(id: string): Promise<string> {
  if (state.users[id]) return state.users[id];
  const rows = await phoenix.stores
    .sql<{ name: string | null }>(`SELECT json_extract(v, '$.username') AS name FROM users WHERE k = ?`, pad(id))
    .catch(() => []);
  return rows[0]?.name ?? "Someone";
}

if (relationshipRemove) {
  phoenix.on(relationshipRemove, ({ id, type }) => {
    delete state.relationships[id];
    save();
    if (manual.delete(id)) return;
    if (type === FRIEND && settings.friends) {
      void userName(id).then((name) => notify(`${name} removed you as a friend.`));
    } else if (type === INCOMING_REQUEST && settings.friendRequestCancels) {
      void userName(id).then((name) => notify(`A friend request from ${name} has been removed.`));
    }
  });
}

phoenix.on(gateway.guildCreate, (guild: Phoenix.GatewayGuild & ReadyGuild) => {
  state.guilds[guild.id] = guild.properties?.name ?? guild.name ?? state.guilds[guild.id] ?? "an unnamed server";
  save();
});

if (guildDelete) {
  phoenix.on(guildDelete, ({ id, unavailable }) => {
    // An outage takes a server away too, with `unavailable` set.
    if (unavailable) return;
    const name = state.guilds[id];
    delete state.guilds[id];
    save();
    if (manual.delete(id) || name === undefined || !settings.servers) return;
    notify(`You were removed from the server ${name}.`);
  });
}

if (channelCreate) {
  phoenix.on(channelCreate, (channel) => {
    if (channel.type !== GROUP_DM) return;
    state.groups[channel.id] = groupName(channel, state.users);
    save();
  });
}

if (channelDelete) {
  phoenix.on(channelDelete, ({ id, type }) => {
    if (type !== GROUP_DM) return;
    const name = state.groups[id];
    delete state.groups[id];
    save();
    if (manual.delete(id) || name === undefined || !settings.groups) return;
    notify(`You were removed from the group ${name}.`);
  });
}

expose("relationship-notifier", { diff, fromReady, state: () => state });
