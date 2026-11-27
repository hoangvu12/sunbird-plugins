// @description Adds "Server Info" to the server context menu, a port of Vencord's ServerInfo
// @version 1.0.0
// @author ported from Vencord (Ven, Nuckyz)

import { expose } from "../../../lib/expose";

// Vencord's modal has tabs of friends, blocked and ignored users with avatars. Here it is one page
// of text, read from Phoenix's cache, with a server GET for live member counts. Friends, blocked
// and ignored users are only those whose membership Phoenix has cached; Vencord asks the gateway
// for the rest.

const DISCORD_EPOCH = 1420070400000n;
const pad = (id: string) => id.padStart(20, "0");

/// When a snowflake was made, in ms since the Unix epoch.
const snowflakeTime = (id: string) => Number((BigInt(id) >> 22n) + DISCORD_EPOCH);

const VERIFICATION = ["None", "Low", "Medium", "High", "Highest"];

/// Channel types by name, threads left out since the cache only holds the active ones.
const CHANNEL_TYPES: Record<number, string> = {
  0: "text",
  2: "voice",
  4: "category",
  5: "announcement",
  13: "stage",
  15: "forum",
  16: "media",
};

interface Guild {
  member_count?: number;
  joined_at_ms?: number;
  roles?: unknown[];
  emojis?: unknown[];
  stickers?: unknown[];
  properties?: {
    id?: string;
    name?: string;
    description?: string | null;
    owner_id?: string;
    icon?: string | null;
    banner?: string | null;
    vanity_url_code?: string | null;
    preferred_locale?: string;
    verification_level?: number;
    premium_tier?: number;
    premium_subscription_count?: number;
    features?: string[];
  };
}

interface User {
  username?: string;
  global_name?: string | null;
  discriminator?: string;
}

/// What the page shows, gathered before it is laid out.
interface Info {
  guildId: string;
  guild: Guild;
  owner: User | null;
  channels: Record<number, number>;
  counts: { members?: number; online?: number } | null;
  people: { friends: string[]; blocked: string[]; ignored: string[] };
}

const date = (ms: number) => new Date(ms).toLocaleString();

function userName(user: User | null, id: string | undefined): string {
  if (!id) return "unknown";
  if (!user?.username) return id;
  const tag = user.discriminator && user.discriminator !== "0" ? `#${user.discriminator}` : "";
  const name = `${user.username}${tag}`;
  return user.global_name && user.global_name !== user.username ? `${user.global_name} (${name}, ${id})` : `${name} (${id})`;
}

function channelLine(counts: Record<number, number>): string {
  const parts: string[] = [];
  let total = 0;
  for (const [type, count] of Object.entries(counts)) {
    const name = CHANNEL_TYPES[Number(type)];
    if (!name) continue;
    parts.push(`${count} ${name}`);
    if (name !== "category") total += count;
  }
  return parts.length ? `${total} (${parts.join(", ")})` : "?";
}

/// The page's lines, as `[name, value]` pairs, from what was gathered.
function fields(info: Info): [string, string][] {
  const p = info.guild.properties ?? {};
  const members = info.counts?.members ?? info.guild.member_count;
  const roles = info.guild.roles?.length;
  return [
    ["Server Owner", userName(info.owner, p.owner_id)],
    ["Created At", date(snowflakeTime(info.guildId))],
    ["Joined At", info.guild.joined_at_ms ? date(info.guild.joined_at_ms) : "-"],
    [
      "Members",
      members == null ? "?" : info.counts?.online != null ? `${members} (${info.counts.online} online)` : `${members}`,
    ],
    ["Vanity Link", p.vanity_url_code ? `discord.gg/${p.vanity_url_code}` : "-"],
    ["Preferred Locale", p.preferred_locale || "-"],
    ["Verification Level", VERIFICATION[p.verification_level ?? -1] ?? "?"],
    ["Server Boosts", `${p.premium_subscription_count ?? 0} (Level ${p.premium_tier ?? 0})`],
    ["Channels", channelLine(info.channels)],
    // Minus @everyone, like Vencord.
    ["Roles", roles == null ? "?" : `${Math.max(0, roles - 1)}`],
    ["Emojis", `${info.guild.emojis?.length ?? 0}`],
    ["Stickers", `${info.guild.stickers?.length ?? 0}`],
  ];
}

function cdn(kind: "icons" | "banners", guildId: string, hash: string | null | undefined, size: number) {
  if (!hash) return null;
  const ext = hash.startsWith("a_") ? "gif" : "png";
  return `https://cdn.discordapp.com/${kind}/${guildId}/${hash}.${ext}?size=${size}`;
}

async function gather(guildId: string): Promise<Info | null> {
  const rows = await phoenix.stores.sql<{ v: string }>(`SELECT CAST(v AS TEXT) AS v FROM guilds WHERE k = ?`, pad(guildId));
  if (!rows[0]) return null;
  const guild = JSON.parse(rows[0].v) as Guild;
  const ownerId = guild.properties?.owner_id;

  const [owner, channels, counts, people] = await Promise.all([
    ownerId ? lookupUser(ownerId) : Promise.resolve(null),
    phoenix.stores
      .sql<{ t: number; n: number }>(
        `SELECT json_extract(v, '$.type') AS t, count(*) AS n FROM channels
          WHERE substr(k, 1, 20) = ? GROUP BY t`,
        pad(guildId),
      )
      .then((list) => Object.fromEntries(list.map((row) => [row.t, row.n]))),
    liveCounts(guildId),
    relationshipsIn(guildId),
  ]);
  return { guildId, guild, owner, channels, counts, people };
}

async function lookupUser(id: string): Promise<User | null> {
  const rows = await phoenix.stores.sql<{ v: string }>(`SELECT CAST(v AS TEXT) AS v FROM users WHERE k = ?`, pad(id));
  if (rows[0]) return JSON.parse(rows[0].v) as User;
  const res = await phoenix.discord.get(`/users/${id}`).catch(() => null);
  return res?.ok ? res.json<User>() : null;
}

/// Approximate member and online counts from Discord, or null when it does not answer.
async function liveCounts(guildId: string): Promise<Info["counts"]> {
  const res = await phoenix.discord.get(`/guilds/${guildId}?with_counts=true`).catch(() => null);
  if (!res?.ok) return null;
  const body = res.json<{ approximate_member_count?: number; approximate_presence_count?: number }>();
  return { members: body.approximate_member_count, online: body.approximate_presence_count };
}

/// Friends, blocked and ignored users that Phoenix has cached as members of the server.
async function relationshipsIn(guildId: string): Promise<Info["people"]> {
  const rows = await phoenix.stores.sql<{ t: number; ignored: number | null; name: string | null; id: string }>(
    `SELECT json_extract(r.v, '$.type') AS t,
            json_extract(r.v, '$.user_ignored') AS ignored,
            json_extract(r.v, '$.id') AS id,
            coalesce(json_extract(m.v, '$.nick'), json_extract(u.v, '$.global_name'),
                     json_extract(u.v, '$.username')) AS name
       FROM relationships r
       JOIN members m ON m.k = ? || ':' || r.k
       LEFT JOIN users u ON u.k = r.k`,
    pad(guildId),
  );
  const people: Info["people"] = { friends: [], blocked: [], ignored: [] };
  for (const row of rows) {
    const name = row.name ?? row.id;
    if (row.t === 1) people.friends.push(name);
    if (row.t === 2) people.blocked.push(name);
    if (row.ignored) people.ignored.push(name);
  }
  return people;
}

function list(names: string[]): string {
  return names.length ? names.sort((a, b) => a.localeCompare(b)).join("\n") : "None cached";
}

async function open(guildId: string) {
  const info = await gather(guildId);
  if (!info) {
    phoenix.ui.toast("This server is not in Phoenix's cache");
    return;
  }
  const p = info.guild.properties ?? {};
  const icon = cdn("icons", guildId, p.icon, 512);
  const banner = cdn("banners", guildId, p.banner, 1024);
  const header = [p.name ?? guildId, p.description].filter(Boolean).join("\n\n");
  const links: Phoenix.PageButton[] = [];
  if (icon) links.push({ label: "Copy icon URL", icon: "res://ic_mana_browser_link", onPress: () => copy(icon) });
  if (banner) links.push({ label: "Copy banner URL", icon: "res://ic_mana_browser_link", onPress: () => copy(banner) });
  links.push({ label: "Copy server ID", icon: "message.actions.copy_id", onPress: () => copy(guildId) });

  const features = [...(p.features ?? [])].sort();
  phoenix.ui.openPage({
    title: p.name ?? "Server Info",
    sections: [
      { type: "text", text: header },
      { type: "text", title: "Server Info", text: fields(info).map(([k, v]) => `${k}: ${v}`).join("\n") },
      { type: "buttons", buttons: links },
      { type: "text", title: `Friends (${info.people.friends.length})`, text: list(info.people.friends) },
      { type: "text", title: `Blocked Users (${info.people.blocked.length})`, text: list(info.people.blocked) },
      { type: "text", title: `Ignored Users (${info.people.ignored.length})`, text: list(info.people.ignored) },
      { type: "code", title: `Features (${features.length})`, text: features.join("\n") || "None" },
    ],
  });
}

function copy(text: string) {
  phoenix.ui.copy(text);
  phoenix.ui.toast("Copied");
}

const menu = phoenix.ui.menus?.guild;
if (menu) {
  phoenix.ui.addContextMenuItem?.({
    menu,
    label: "Server Info",
    icon: "res://ic_mana_circle_information",
    onPress({ guildId }) {
      open(guildId).catch((error) => {
        phoenix.log.warn("opening server info failed", error);
        phoenix.ui.toast("Could not read this server");
      });
    },
  });
} else {
  phoenix.log.warn("this runtime has no server context menu");
}

expose("server-info", { snowflakeTime, fields, channelLine, userName, gather });
