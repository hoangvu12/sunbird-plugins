// @description View the permissions of a member, a channel's overwrites and a server's roles, a port of Vencord's PermissionsViewer
// @version 1.0.0
// @author ported from Vencord (Nuckyz, Ven)

import { expose } from "../../../lib/expose";

// Vencord reads Discord's permission stores. Phoenix's are not reachable, so permissions are
// computed here from the cached roles, member roles and channel overwrites, following Discord's
// documented order: @everyone, roles, Administrator, then the channel's @everyone, role and member
// overwrites. Not modelled: timeouts (which leave only View Channel and Read Message History),
// the implicit denials that follow a missing View Channel or Send Messages, and threads inheriting
// their parent's overwrites. Vencord's button in the profile's role list has no Phoenix placement.

const settings = phoenix.settings.define({
  permissionsSortOrder: {
    type: "select",
    title: "Role order",
    description: "Which role is named first as granting a permission",
    options: [
      { value: "highest", label: "Highest role" },
      { value: "lowest", label: "Lowest role" },
    ],
    default: "highest",
  },
});

/// Discord's permission bits, from docs.discord.food. Unknown bits show as `Bit n`.
const PERMISSIONS: [bit: number, name: string][] = [
  [0, "Create Invite"],
  [1, "Kick Members"],
  [2, "Ban Members"],
  [3, "Administrator"],
  [4, "Manage Channels"],
  [5, "Manage Server"],
  [6, "Add Reactions"],
  [7, "View Audit Log"],
  [8, "Priority Speaker"],
  [9, "Video"],
  [10, "View Channel"],
  [11, "Send Messages"],
  [12, "Send Text-to-Speech Messages"],
  [13, "Manage Messages"],
  [14, "Embed Links"],
  [15, "Attach Files"],
  [16, "Read Message History"],
  [17, "Mention @everyone, @here and All Roles"],
  [18, "Use External Emoji"],
  [19, "View Server Insights"],
  [20, "Connect"],
  [21, "Speak"],
  [22, "Mute Members"],
  [23, "Deafen Members"],
  [24, "Move Members"],
  [25, "Use Voice Activity"],
  [26, "Change Nickname"],
  [27, "Manage Nicknames"],
  [28, "Manage Roles"],
  [29, "Manage Webhooks"],
  [30, "Manage Expressions"],
  [31, "Use Application Commands"],
  [32, "Request to Speak"],
  [33, "Manage Events"],
  [34, "Manage Threads"],
  [35, "Create Public Threads"],
  [36, "Create Private Threads"],
  [37, "Use External Stickers"],
  [38, "Send Messages in Threads"],
  [39, "Use Activities"],
  [40, "Timeout Members"],
  [41, "View Creator Monetization Analytics"],
  [42, "Use Soundboard"],
  [43, "Create Expressions"],
  [44, "Create Events"],
  [45, "Use External Sounds"],
  [46, "Send Voice Messages"],
  [48, "Set Voice Channel Status"],
  [49, "Create Polls"],
  [50, "Use External Apps"],
  [51, "Pin Messages"],
  [52, "Bypass Slowmode"],
];
const NAMES = new Map(PERMISSIONS);
const ALL = PERMISSIONS.reduce((all, [bit]) => all | (1n << BigInt(bit)), 0n);
const ADMINISTRATOR = 1n << 3n;

const ROLE = 0;
const MEMBER = 1;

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

interface Member {
  userId: string;
  roles: string[];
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

/// The names of every set bit in `mask`, in bit order.
function names(mask: bigint): string[] {
  const out: string[] = [];
  for (let bit = 0; mask >> BigInt(bit) !== 0n; bit++) {
    if ((mask >> BigInt(bit)) & 1n) out.push(NAMES.get(bit) ?? `Bit ${bit}`);
  }
  return out;
}

/// A member's server-wide permissions. `everyone` is the role whose id is the server's.
function basePermissions(everyone: Role | undefined, roles: Role[], owner: boolean): bigint {
  if (owner) return ALL;
  let mask = everyone?.permissions ?? 0n;
  for (const role of roles) mask |= role.permissions;
  return mask & ADMINISTRATOR ? ALL : mask;
}

/// A member's permissions in one channel, from their server-wide `base`.
function channelPermissions(
  base: bigint,
  overwrites: Overwrite[],
  guildId: string,
  member: Member,
): bigint {
  if (base & ADMINISTRATOR) return ALL;
  let mask = base;
  const everyone = overwrites.find((o) => o.type === ROLE && o.id === guildId);
  if (everyone) mask = (mask & ~everyone.deny) | everyone.allow;
  let allow = 0n;
  let deny = 0n;
  for (const o of overwrites) {
    if (o.type === ROLE && o.id !== guildId && member.roles.includes(o.id)) {
      allow |= o.allow;
      deny |= o.deny;
    }
  }
  mask = (mask & ~deny) | allow;
  const own = overwrites.find((o) => o.type === MEMBER && o.id === member.userId);
  if (own) mask = (mask & ~own.deny) | own.allow;
  return mask;
}

const byOrder = (a: Role, b: Role) =>
  settings.permissionsSortOrder === "lowest" ? a.position - b.position : b.position - a.position;

/// One line per permission the member has, naming the roles that grant it.
function grants(mask: bigint, roles: Role[], owner: boolean): string[] {
  const sorted = [...roles].sort(byOrder);
  const lines: string[] = [];
  for (const [bit, name] of PERMISSIONS) {
    const flag = 1n << BigInt(bit);
    if (!(mask & flag)) continue;
    const from = sorted.filter((role) => role.permissions & flag || role.permissions & ADMINISTRATOR);
    const by = [...(owner ? ["Server Owner"] : []), ...from.map((role) => role.name)];
    lines.push(by.length ? `${name}: ${by.join(", ")}` : name);
  }
  return lines;
}

interface Guild {
  id: string;
  name: string;
  ownerId: string | null;
  roles: Role[];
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

/// The member from the cache, or from Discord when Phoenix has not cached them.
async function loadMember(guildId: string, userId: string): Promise<(Member & { name: string }) | null> {
  const rows = await phoenix.stores.sql<{ roles: string | null; nick: string | null; name: string | null }>(
    `SELECT json_extract(m.v, '$.roles') AS roles, json_extract(m.v, '$.nick') AS nick,
            coalesce(json_extract(u.v, '$.global_name'), json_extract(u.v, '$.username')) AS name
       FROM members m LEFT JOIN users u ON u.k = ?
      WHERE m.k = ?`,
    pad(userId),
    `${pad(guildId)}:${pad(userId)}`,
  );
  if (rows[0]) {
    return {
      userId,
      roles: rows[0].roles ? (JSON.parse(rows[0].roles) as string[]) : [],
      name: rows[0].nick ?? rows[0].name ?? userId,
    };
  }
  const res = await phoenix.discord.get(`/guilds/${guildId}/members/${userId}`).catch(() => null);
  if (!res?.ok) return null;
  const member = res.json<{ roles?: string[]; nick?: string | null; user?: { username?: string; global_name?: string | null } }>();
  return {
    userId,
    roles: member.roles ?? [],
    name: member.nick ?? member.user?.global_name ?? member.user?.username ?? userId,
  };
}

function memberRoles(guild: Guild, member: Member): { everyone?: Role; roles: Role[] } {
  return {
    everyone: guild.roles.find((role) => role.id === guild.id),
    roles: guild.roles.filter((role) => role.id !== guild.id && member.roles.includes(role.id)),
  };
}

async function showMember(guildId: string, userId: string) {
  const guild = await loadGuild(guildId);
  if (!guild) return phoenix.ui.toast("This server is not in Phoenix's cache");
  const member = await loadMember(guildId, userId);
  if (!member) return phoenix.ui.toast("This user is not a member of the server");
  const owner = guild.ownerId === userId;
  const { everyone, roles } = memberRoles(guild, member);
  const mask = basePermissions(everyone, roles, owner);
  const all = everyone ? [...roles, everyone] : roles;
  phoenix.ui.openPage({
    title: `${member.name}'s permissions`,
    sections: [
      { type: "text", title: "Server", text: `${guild.name}${owner ? "\nServer owner: has every permission" : ""}` },
      { type: "text", title: `Roles (${roles.length})`, text: [...all].sort(byOrder).map((r) => r.name).join("\n") },
      { type: "text", title: "Permissions", text: grants(mask, all, owner).join("\n") || "None" },
    ],
  });
}

function overwriteLines(overwrite: Overwrite): string {
  const allow = names(overwrite.allow);
  const deny = names(overwrite.deny);
  return [
    allow.length ? `Allowed: ${allow.join(", ")}` : "",
    deny.length ? `Denied: ${deny.join(", ")}` : "",
  ].filter(Boolean).join("\n") || "No changes";
}

async function showChannel(channelId: string) {
  const rows = await phoenix.stores.sql<{ k: string; name: string | null; o: string | null }>(
    `SELECT c.k AS k, json_extract(c.v, '$.name') AS name, CAST(o.v AS TEXT) AS o
       FROM channels c LEFT JOIN channel_overwrites o ON o.k = c.k
      WHERE substr(c.k, 22) = ?`,
    pad(channelId),
  );
  const row = rows[0];
  if (!row) return phoenix.ui.toast("This channel is not in Phoenix's cache");
  const guildId = unpad(row.k.slice(0, 20));
  const guild = await loadGuild(guildId);
  if (!guild) return phoenix.ui.toast("This channel's server is not in Phoenix's cache");
  const overwrites: Overwrite[] = (row.o ? (JSON.parse(row.o) as { id: string; type: number; allow?: string; deny?: string }[]) : []).map(
    (o) => ({ id: o.id, type: o.type, allow: bits(o.allow), deny: bits(o.deny) }),
  );
  const rolesById = new Map(guild.roles.map((role) => [role.id, role]));
  // Role overwrites highest role first, like Vencord, then members.
  overwrites.sort((a, b) => {
    if (a.type !== b.type) return a.type - b.type;
    return (rolesById.get(b.id)?.position ?? 0) - (rolesById.get(a.id)?.position ?? 0);
  });
  const memberIds = overwrites.filter((o) => o.type === MEMBER).map((o) => pad(o.id));
  const userNames = new Map<string, string>();
  if (memberIds.length) {
    const users = await phoenix.stores.sql<{ k: string; name: string | null }>(
      `SELECT k, coalesce(json_extract(v, '$.global_name'), json_extract(v, '$.username')) AS name
         FROM users WHERE k IN (${memberIds.map(() => "?").join(", ")})`,
      ...memberIds,
    );
    for (const user of users) if (user.name) userNames.set(unpad(user.k), user.name);
  }

  const sections: Phoenix.PageSection[] = [];
  const me = await phoenix.discord.me().catch(() => null);
  const mine = me ? await loadMember(guildId, me.id) : null;
  if (me && mine) {
    const { everyone, roles } = memberRoles(guild, mine);
    const owner = guild.ownerId === me.id;
    const mask = channelPermissions(basePermissions(everyone, roles, owner), overwrites, guildId, mine);
    sections.push({ type: "text", title: "Your permissions here", text: names(mask).join("\n") || "None" });
  }
  for (const o of overwrites) {
    const label =
      o.type === ROLE ? (rolesById.get(o.id)?.name ?? `Role ${o.id}`) : `${userNames.get(o.id) ?? o.id} (member)`;
    sections.push({ type: "text", title: label, text: overwriteLines(o) });
  }
  if (!overwrites.length) sections.push({ type: "text", text: "This channel has no permission overwrites." });
  phoenix.ui.openPage({ title: `#${row.name ?? channelId} permissions`, sections });
}

async function showGuild(guildId: string) {
  const guild = await loadGuild(guildId);
  if (!guild) return phoenix.ui.toast("This server is not in Phoenix's cache");
  const roles = [...guild.roles].sort(byOrder);
  phoenix.ui.openPage({
    title: `${guild.name} roles`,
    sections: roles.map((role) => ({
      type: "text" as const,
      title: role.name,
      text: role.permissions & ADMINISTRATOR ? "Administrator (every permission)" : names(role.permissions).join(", ") || "None",
    })),
  });
}

function run(task: () => Promise<unknown>) {
  task().catch((error) => {
    phoenix.log.warn("reading permissions failed", error);
    phoenix.ui.toast("Could not read permissions");
  });
}

const menus = phoenix.ui.menus;
const icon = "res://ic_mana_shield_at";
if (menus?.user) {
  phoenix.ui.addContextMenuItem?.({
    menu: menus.user,
    label: "View Permissions",
    icon,
    visible: ({ guildId }) => guildId != null,
    onPress({ userId, guildId }) {
      if (guildId) run(() => showMember(guildId, userId));
    },
  });
}
if (menus?.channel) {
  phoenix.ui.addContextMenuItem?.({
    menu: menus.channel,
    label: "View Permissions",
    icon,
    onPress: ({ channelId }) => run(() => showChannel(channelId)),
  });
}
if (menus?.guild) {
  phoenix.ui.addContextMenuItem?.({
    menu: menus.guild,
    label: "View Role Permissions",
    icon,
    onPress: ({ guildId }) => run(() => showGuild(guildId)),
  });
}
if (!menus) phoenix.log.warn("this runtime has no context menus");

expose("permissions-viewer", {
  names: (mask: string) => names(BigInt(mask)),
  basePermissions,
  channelPermissions,
  grants,
  /// Computes `userId`'s server-wide permissions from the cache, without opening a page.
  async member(guildId: string, userId: string) {
    const guild = await loadGuild(guildId);
    const member = guild && (await loadMember(guildId, userId));
    if (!guild || !member) return null;
    const { everyone, roles } = memberRoles(guild, member);
    return names(basePermissions(everyone, roles, guild.ownerId === userId));
  },
});
