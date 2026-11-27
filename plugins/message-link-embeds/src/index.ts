// @description A text preview under messages that link another message, a port of Vencord's MessageLinkEmbeds
// @version 1.0.0
// @author ported from Vencord (TheSun, Ven, RyanCaoDev)

import { expose } from "../../../lib/expose";

// Vencord draws the linked message as a rich or AutoMod-style embed. Plugins can only add lines of
// text under a message, so the preview is the author, where it was sent, when, and the first lines
// of its text, with images and embeds counted instead of shown. The linked message comes from
// Phoenix's cache, else one `GET /channels/:id/messages?around=` per link, queued one at a time like
// Vencord's. A link to a channel you cannot see gets no preview, as Discord refuses the fetch.

const settings = phoenix.settings.define({
  listMode: {
    type: "select",
    title: "List mode",
    description: "Whether the ID list below blocks or allows previews",
    options: [
      { value: "blacklist", label: "Blacklist" },
      { value: "whitelist", label: "Whitelist" },
    ],
    default: "blacklist",
  },
  idList: {
    type: "text",
    multiline: true,
    title: "ID list",
    description: "Server, channel or user (the one who posted the link) IDs, separated by commas, spaces or lines",
    default: "",
  },
  fetch: {
    type: "switch",
    title: "Fetch messages Phoenix has not loaded",
    description: "Off, only messages already in Phoenix's cache get a preview",
    default: true,
  },
  lines: {
    type: "number",
    title: "Lines of text",
    description: "How many lines of the linked message to show, 1 to 10",
    default: 3,
  },
  clearCache: {
    type: "button",
    title: "Clear the linked message cache",
    onPress() {
      cache.clear();
      remover.update?.();
      phoenix.ui.toast("Cleared");
    },
  },
});

const LINK = /(?<!<)https?:\/\/(?:\w+\.)?discord(?:app)?\.com\/channels\/(\d{17,20}|@me)\/(\d{17,20})\/(\d{17,20})/g;
const MAX_LINKS = 5;
const MAX_LINE = 200;
const MUTED = 0xff949ba4;

interface Link {
  guildId: string | null;
  channelId: string;
  messageId: string;
}

/// The distinct message links in `content`, at most five like Vencord.
function findLinks(content: string): Link[] {
  const seen = new Set<string>();
  const links: Link[] = [];
  for (const [, guild, channelId, messageId] of content.matchAll(LINK)) {
    if (seen.has(messageId) || links.length >= MAX_LINKS) continue;
    seen.add(messageId);
    links.push({ guildId: guild === "@me" ? null : guild, channelId, messageId });
  }
  return links;
}

/// Whether the ID list lets `link`, posted by `authorId`, get a preview.
function allowed(link: Link, authorId: string | undefined, mode: string = settings.listMode, list: string = settings.idList): boolean {
  const ids = new Set(list.split(/[\s,]+/).filter(Boolean));
  const listed = [link.guildId, link.channelId, authorId].some((id) => id && ids.has(id));
  return mode === "whitelist" ? listed : !listed;
}

/// `content` with custom emoji as `:name:` and whitespace runs folded, cut to `lines` lines.
function excerpt(content: string, lines: number): string[] {
  const text = content.replace(/<a?:(\w+):\d{17,20}>/g, ":$1:").replace(/[ \t]+/g, " ");
  const out = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => (line.length > MAX_LINE ? `${line.slice(0, MAX_LINE - 1)}…` : line));
  if (out.length > lines) return [...out.slice(0, lines - 1), `${out[lines - 1]} …`];
  return out;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/// What `message` holds besides text, like "2 attachments, 1 embed".
function extras(message: Phoenix.Message): string {
  const parts: string[] = [];
  if (message.attachments?.length) parts.push(plural(message.attachments.length, "attachment"));
  if (message.embeds?.length) parts.push(plural(message.embeds.length, "embed"));
  if (message.sticker_items?.length) parts.push(plural(message.sticker_items.length, "sticker"));
  if (message.message_snapshots?.length) parts.push("a forwarded message");
  return parts.join(", ");
}

function when(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString();
}

/// The preview lines for `message`, sent in `place` (like "#general" or "Direct Message").
function preview(message: Phoenix.Message, place: string, lines: number): string[] {
  const author = message.author?.global_name || message.author?.username || "Unknown user";
  const head = [author, place, when(message.timestamp)].filter(Boolean).join(" · ");
  const body = excerpt(message.content ?? "", lines);
  const more = extras(message);
  if (!body.length) body.push(more ? `[no content, ${more}]` : "[no content]");
  else if (more) body.push(`[${more}]`);
  return [`↪ ${head}`, ...body.map((line) => `┃ ${line}`)];
}

const pad = (id: string) => id.padStart(20, "0");

interface Cached {
  message: Phoenix.Message | null;
}

// `channel:message` to the linked message, or null when it could not be loaded.
const cache = new Map<string, Cached>();
const places = new Map<string, string>();

async function cachedMessage(channelId: string, messageId: string): Promise<Phoenix.Message | null> {
  const [row] = await phoenix.stores.sql<{ v: string }>(`SELECT CAST(v AS TEXT) AS v FROM messages WHERE k = ?`, `${pad(channelId)}:${pad(messageId)}`);
  return row ? (JSON.parse(row.v) as Phoenix.Message) : null;
}

/// The message with `id` anywhere in Phoenix's cache, for the message an accessory belongs to.
async function messageById(id: string): Promise<Phoenix.Message | null> {
  const [row] = await phoenix.stores.sql<{ v: string }>(
    `SELECT CAST(v AS TEXT) AS v FROM messages WHERE k = (SELECT k FROM messages WHERE k LIKE ? LIMIT 1)`,
    `%:${pad(id)}`,
  );
  return row ? (JSON.parse(row.v) as Phoenix.Message) : null;
}

// One fetch at a time, like Vencord's queue, so a wall of links doesn't hit the rate limit.
let queue: Promise<unknown> = Promise.resolve();
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const run = queue.then(task, task);
  queue = run.catch(() => undefined);
  return run;
}

async function fetchMessage(channelId: string, messageId: string): Promise<Phoenix.Message | null> {
  const res = await phoenix.discord.get(`/channels/${channelId}/messages?limit=1&around=${messageId}`);
  if (!res.ok) return null;
  const [message] = res.json<Phoenix.Message[]>();
  return message?.id === messageId ? message : null;
}

async function linkedMessage(link: Link): Promise<Phoenix.Message | null> {
  const key = `${link.channelId}:${link.messageId}`;
  const known = cache.get(key);
  if (known) return known.message;
  let message = await cachedMessage(link.channelId, link.messageId).catch(() => null);
  if (!message && settings.fetch) {
    message = await enqueue(() => fetchMessage(link.channelId, link.messageId)).catch(() => null);
  }
  // A miss is remembered too, so scrolling past the link doesn't fetch it again.
  cache.set(key, { message });
  return message;
}

/// Where `channelId` is, like "#general · Server" or "Direct Message".
async function place(channelId: string): Promise<string> {
  const known = places.get(channelId);
  if (known) return known;
  const [row] = await phoenix.stores
    .sql<{ name: string | null; type: number | null; guild: string | null }>(
      `SELECT json_extract(c.v, '$.name') AS name, json_extract(c.v, '$.type') AS type,
              json_extract(g.v, '$.properties.name') AS guild
         FROM channels c LEFT JOIN guilds g ON g.k = substr(c.k, 1, 20)
        WHERE substr(c.k, 22) = ?`,
      pad(channelId),
    )
    .catch(() => []);
  let label = "";
  if (row?.type === 1) label = "Direct Message";
  else if (row?.type === 3) label = row.name ? `Group DM ${row.name}` : "Group DM";
  else if (row?.name) label = row.guild ? `#${row.name} · ${row.guild}` : `#${row.name}`;
  if (label) places.set(channelId, label);
  return label;
}

async function render(ctx: Phoenix.MessageContext): Promise<Phoenix.Rendered> {
  const message = ctx.message ?? (await messageById(ctx.messageId));
  const content = message?.content;
  if (!content || !content.includes("/channels/")) return null;
  const lines = Math.min(10, Math.max(1, Math.round(settings.lines || 3)));
  const out: string[] = [];
  for (const link of findLinks(content)) {
    if (link.messageId === ctx.messageId || !allowed(link, message.author?.id)) continue;
    const linked = await linkedMessage(link);
    if (!linked) continue;
    out.push(...preview(linked, await place(link.channelId), lines));
  }
  return out.length ? { text: out.join("\n"), color: MUTED } : null;
}

const remover = phoenix.ui.addMessageAccessory({
  priority: 4,
  render: (ctx) =>
    render(ctx).catch((error) => {
      phoenix.log.warn("message link preview failed", error);
      return null;
    }),
});

expose("message-link-embeds", { findLinks, allowed, excerpt, extras, preview });
