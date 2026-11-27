// @description Lists the channels of a server you cannot see, from the server context menu, an interim port of Vencord's ShowHiddenChannels
// @version 1.0.0
// @author ported from Vencord (BigDuck, AverageReactEnjoyer, D3SOX, Ven, Nuckyz, Nickyux, Rini)

import { expose } from "../../../lib/expose";

// Vencord puts hidden channels back into the channel list with a lock screen. Phoenix's channel
// list cannot be patched from a plugin, so this lists them on a page instead, computed from
// Phoenix's cache: the channel stubs Discord sends, the server's roles, your member roles and the
// channel overwrites. Discord now obfuscates hidden channels (see Vencord's own notice): most
// arrive with a placeholder name, no topic and a single @everyone overwrite denying View Channel,
// so for those only the type, category, position, creation and last activity are real, and the
// roles shown as able to see them are the ones with Administrator.

const VIEW_CHANNEL = 1n << 10n;
const ADMINISTRATOR = 1n << 3n;
const ALL = (1n << 53n) - 1n;
const ROLE = 0;
const MEMBER = 1;
const CATEGORY = 4;
const DISCORD_EPOCH = 1420070400000n;

/// Channel types by name. Threads are left out, the cache only holds the active ones.
const CHANNEL_TYPES: Record<number, string> = {
  0: "text",
  2: "voice",
  4: "category",
  5: "announcement",
  13: "stage",
  15: "forum",
  16: "media",
};

interface Role {
  id: string;
  name: string;
  permissions: bigint;
  position: number;
}

interface Overwrite {
  id: string;
  type: number;
  allow: bigint;
  deny: bigint;
}

interface Channel {
  id: string;
  name: string;
  type: number;
  position: number;
  parentId: string | null;
  topic: string | null;
  nsfw: boolean;
  lastMessageId: string | null;
  slowmode: number;
  bitrate: number | null;
  userLimit: number | null;
  overwrites: Overwrite[];
}

interface Guild {
  id: string;
  name: string;
  ownerId: string | null;
  roles: Role[];
}

const pad = (id: string) => id.padStart(20, "0");
const unpad = (id: string) => id.replace(/^0+/, "") || "0";
const bits = (value: unknown) => {
  try {
    return BigInt(typeof value === "string" || typeof value === "number" ? value : 0);
  } catch {
    return 0n;
  }
};
const snowflakeTime = (id: string) => Number((BigInt(id) >> 22n) + DISCORD_EPOCH);
const date = (id: string) => new Date(snowflakeTime(id)).toISOString().slice(0, 10);

/// Permissions in one channel from server-wide `base`, in Discord's documented order: @everyone
/// overwrite, the member's role overwrites together, then the member's own overwrite.
function channelPermissions(
  base: bigint,
  overwrites: Overwrite[],
  guildId: string,
  userId: string | null,
  roles: string[],
): bigint {
  if (base & ADMINISTRATOR) return ALL;
  let mask = base;
  const everyone = overwrites.find((o) => o.type === ROLE && o.id === guildId);
  if (everyone) mask = (mask & ~everyone.deny) | everyone.allow;
  let allow = 0n;
  let deny = 0n;
  for (const o of overwrites) {
    if (o.type === ROLE && o.id !== guildId && roles.includes(o.id)) {
      allow |= o.allow;
      deny |= o.deny;
    }
  }
  mask = (mask & ~deny) | allow;
  const own = userId ? overwrites.find((o) => o.type === MEMBER && o.id === userId) : undefined;
  if (own) mask = (mask & ~own.deny) | own.allow;
  return mask;
}

/// Server-wide permissions of someone holding `roles` (besides @everyone).
function basePermissions(guild: Guild, roles: string[], owner: boolean): bigint {
  if (owner) return ALL;
  let mask = guild.roles.find((role) => role.id === guild.id)?.permissions ?? 0n;
  for (const role of guild.roles) if (roles.includes(role.id)) mask |= role.permissions;
  return mask & ADMINISTRATOR ? ALL : mask;
}

/// The roles that can view `channel` on their own (with only @everyone besides), highest first,
/// and the members a member overwrite lets in.
function viewers(guild: Guild, channel: Channel): { roles: Role[]; members: string[] } {
  const roles = guild.roles
    .filter((role) => {
      const held = role.id === guild.id ? [] : [role.id];
      const base = basePermissions(guild, held, false);
      return channelPermissions(base, channel.overwrites, guild.id, null, held) & VIEW_CHANNEL;
    })
    .sort((a, b) => b.position - a.position);
  const members = channel.overwrites
    .filter((o) => o.type === MEMBER && o.allow & VIEW_CHANNEL)
    .map((o) => o.id);
  return { roles, members };
}

async function loadGuild(guildId: string): Promise<Guild | null> {
  const rows = await phoenix.stores.sql<{ v: string }>(`SELECT CAST(v AS TEXT) AS v FROM guilds WHERE k = ?`, pad(guildId));
  if (!rows[0]) return null;
  const raw = JSON.parse(rows[0].v) as {
    properties?: { name?: string; owner_id?: string };
    roles?: { id: string; name?: string; permissions?: string; position?: number }[];
  };
  return {
    id: guildId,
    name: raw.properties?.name ?? guildId,
    ownerId: raw.properties?.owner_id ?? null,
    roles: (raw.roles ?? []).map((role) => ({
      id: role.id,
      name: role.id === guildId ? "@everyone" : (role.name ?? role.id),
      permissions: bits(role.permissions),
      position: role.position ?? 0,
    })),
  };
}

async function loadChannels(guildId: string): Promise<Channel[]> {
  const rows = await phoenix.stores.sql<{ v: string; o: string | null; topic: string | null }>(
    `SELECT CAST(c.v AS TEXT) AS v, CAST(o.v AS TEXT) AS o, CAST(t.v AS TEXT) AS topic
       FROM channels c
       LEFT JOIN channel_overwrites o ON o.k = c.k
       LEFT JOIN channel_topics t ON t.k = c.k
      WHERE substr(c.k, 1, 20) = ?`,
    pad(guildId),
  );
  return rows.map((row) => {
    const c = JSON.parse(row.v) as {
      id: string;
      name?: string;
      type?: number;
      position?: number;
      parent_id?: string | null;
      nsfw?: boolean;
      last_message_id?: string | null;
      rate_limit_per_user?: number;
      bitrate?: number;
      user_limit?: number;
    };
    const overwrites = row.o
      ? (JSON.parse(row.o) as { id: string; type: number; allow?: string; deny?: string }[])
      : [];
    return {
      id: c.id,
      name: c.name ?? c.id,
      type: c.type ?? 0,
      position: c.position ?? 0,
      parentId: c.parent_id ?? null,
      topic: row.topic || null,
      nsfw: c.nsfw ?? false,
      lastMessageId: c.last_message_id ?? null,
      slowmode: c.rate_limit_per_user ?? 0,
      bitrate: c.bitrate ?? null,
      userLimit: c.user_limit ?? null,
      overwrites: overwrites.map((o) => ({ id: o.id, type: o.type, allow: bits(o.allow), deny: bits(o.deny) })),
    };
  });
}

async function loadMyRoles(guildId: string, userId: string): Promise<string[] | null> {
  const rows = await phoenix.stores.sql<{ roles: string | null }>(
    `SELECT json_extract(v, '$.roles') AS roles FROM members WHERE k = ?`,
    `${pad(guildId)}:${pad(userId)}`,
  );
  if (!rows[0]) return null;
  return rows[0].roles ? (JSON.parse(rows[0].roles) as string[]) : [];
}

/// The channels `userId` cannot view, in channel-list order: categories by position, each followed
/// by its channels. Hidden channels under a visible category stay under it.
function hiddenChannels(guild: Guild, channels: Channel[], userId: string, roles: string[]): Channel[] {
  const base = basePermissions(guild, roles, guild.ownerId === userId);
  if (base === ALL) return [];
  const hidden = channels.filter(
    (c) => !(channelPermissions(base, c.overwrites, guild.id, userId, roles) & VIEW_CHANNEL),
  );
  const byId = new Map(channels.map((c) => [c.id, c]));
  const group = (c: Channel) => (c.type === CATEGORY ? c : (c.parentId && byId.get(c.parentId)) || null);
  return hidden.sort((a, b) => {
    const ga = group(a);
    const gb = group(b);
    const pa = ga ? ga.position + 1 : 0;
    const pb = gb ? gb.position + 1 : 0;
    if (pa !== pb) return pa - pb;
    if ((a.type === CATEGORY) !== (b.type === CATEGORY)) return a.type === CATEGORY ? -1 : 1;
    return a.position - b.position;
  });
}

function describe(guild: Guild, channel: Channel, byId: Map<string, Channel>, names: Map<string, string>): string {
  const lines: string[] = [];
  const type = CHANNEL_TYPES[channel.type] ?? `type ${channel.type}`;
  lines.push(`Type: ${type}${channel.nsfw ? " (age-restricted)" : ""}`);
  const parent = channel.parentId ? byId.get(channel.parentId) : undefined;
  if (parent) lines.push(`Category: ${parent.name}`);
  if (channel.topic) lines.push(`Topic: ${channel.topic}`);
  lines.push(`Created: ${date(channel.id)}`);
  if (channel.lastMessageId) lines.push(`Last message: ${date(channel.lastMessageId)}`);
  if (channel.slowmode > 0) lines.push(`Slowmode: ${channel.slowmode}s`);
  if (channel.bitrate != null && channel.type !== 0) lines.push(`Bitrate: ${channel.bitrate / 1000} kbps`);
  if (channel.userLimit) lines.push(`User limit: ${channel.userLimit}`);
  const { roles, members } = viewers(guild, channel);
  lines.push(`Roles that can see it: ${roles.map((role) => role.name).join(", ") || "none"}`);
  if (members.length) lines.push(`Members let in: ${members.map((id) => names.get(id) ?? id).join(", ")}`);
  lines.push(`ID: ${channel.id}`);
  return lines.join("\n");
}

async function userNames(ids: string[]): Promise<Map<string, string>> {
  const names = new Map<string, string>();
  if (!ids.length) return names;
  const rows = await phoenix.stores.sql<{ k: string; name: string | null }>(
    `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name
       FROM users WHERE k IN (${ids.map(() => "?").join(", ")})`,
    ...ids.map(pad),
  );
  for (const row of rows) if (row.name) names.set(unpad(row.k), row.name);
  return names;
}

async function open(guildId: string) {
  const guild = await loadGuild(guildId);
  if (!guild) return phoenix.ui.toast("This server is not in Phoenix's cache");
  const me = await phoenix.discord.me().catch(() => null);
  if (!me) return phoenix.ui.toast("Phoenix has not loaded your account yet");
  const roles = await loadMyRoles(guildId, me.id);
  if (!roles) return phoenix.ui.toast("Your membership in this server is not cached");
  const channels = await loadChannels(guildId);
  const hidden = hiddenChannels(guild, channels, me.id, roles);
  const title = `Hidden in ${guild.name}`;
  if (!hidden.length) {
    const why = basePermissions(guild, roles, guild.ownerId === me.id) === ALL
      ? "You own this server or have Administrator, so every channel is visible to you."
      : "Phoenix's cache holds no channel you cannot see.";
    phoenix.ui.openPage({ title, sections: [{ type: "text", text: why }] });
    return;
  }
  const byId = new Map(channels.map((c) => [c.id, c]));
  const memberIds = [...new Set(hidden.flatMap((c) => viewers(guild, c).members))];
  const names = await userNames(memberIds);
  const categories = hidden.filter((c) => c.type === CATEGORY).length;
  const summary = [
    `${hidden.length - categories} channels and ${categories} categories are hidden from you, of ${channels.length} cached.`,
    "Discord replaces most hidden channels' names and permission overwrites with placeholders, so names may repeat and the roles listed may only be those with Administrator.",
  ].join("\n");
  phoenix.ui.openPage({
    title,
    sections: [
      { type: "text", text: summary },
      ...hidden.map((channel) => ({
        type: "text" as const,
        title: `${channel.type === CATEGORY ? "" : "#"}${channel.name}`,
        text: describe(guild, channel, byId, names),
      })),
    ],
  });
}

const menu = phoenix.ui.menus?.guild;
if (menu) {
  phoenix.ui.addContextMenuItem?.({
    menu,
    label: "Hidden Channels",
    icon: "res://ic_mana_chat_eye",
    onPress({ guildId }) {
      open(guildId).catch((error) => {
        phoenix.log.warn("listing hidden channels failed", error);
        phoenix.ui.toast("Could not read this server's channels");
      });
    },
  });
} else {
  phoenix.log.warn("this runtime has no server context menu");
}

expose("hidden-channels", {
  channelPermissions,
  basePermissions,
  viewers,
  hiddenChannels,
  /// The hidden channels of `guildId` as plain objects, without opening a page.
  async list(guildId: string) {
    const guild = await loadGuild(guildId);
    const me = await phoenix.discord.me().catch(() => null);
    const roles = me && (await loadMyRoles(guildId, me.id));
    if (!guild || !me || !roles) return null;
    return hiddenChannels(guild, await loadChannels(guildId), me.id, roles).map((c) => ({
      id: c.id,
      name: c.name,
      type: CHANNEL_TYPES[c.type] ?? c.type,
      roles: viewers(guild, c).roles.map((role) => role.name),
    }));
  },
});
