// @description Hides attachments in NSFW channels behind Discord's spoiler cover, a port of Vencord's BlurNSFW
// @version 1.0.0
// @author ported from Vencord (Ven)

import { expose } from "../../../lib/expose";

// Vencord blurs the media of NSFW-channel messages with CSS until hovered. Phoenix has no CSS, so
// this marks their attachments as spoilers before Phoenix sees them, and Phoenix's own spoiler
// cover stands in for the blur: a click reveals instead of a hover, and there is no blur amount.
// Discord tells spoilers by the `SPOILER_` file name prefix, which the IS_SPOILER flag and
// `is_spoiler` back up. Phoenix caches the marked message, so turning the plugin off leaves
// already-loaded attachments covered until the channel's history reloads from Discord.

const IS_SPOILER = 1 << 3;
const PREFIX = "SPOILER_";

const settings = phoenix.settings.define({
  ignoredChannels: {
    type: "text",
    multiline: true,
    title: "Ignored channels",
    description: "Channel ids whose attachments stay uncovered, separated by spaces, commas or lines. A forum or text channel id covers its threads",
    default: "",
  },
});

interface ChannelInfo {
  nsfw: boolean;
  parent: string | null;
}

// Channel id to its NSFW flag and parent, from Phoenix's cache and channel events.
const channels = new Map<string, ChannelInfo>();

const unpad = (id: string) => id.replace(/^0+/, "") || "0";

/// Whether attachments in `channelId` get covered: the channel or its parent is NSFW, and neither
/// is ignored.
function shouldBlur(channelId: string, ignored: string = settings.ignoredChannels): boolean {
  const channel = channels.get(channelId);
  if (!channel) return false;
  const parent = channel.parent ? channels.get(channel.parent) : undefined;
  if (!channel.nsfw && !parent?.nsfw) return false;
  const skip = new Set(ignored.split(/[\s,]+/).filter(Boolean));
  return !skip.has(channelId) && !(channel.parent && skip.has(channel.parent));
}

/// Marks every attachment of `message` as a spoiler, and says whether anything changed.
function spoil(message: { attachments?: Phoenix.Attachment[] }): boolean {
  let changed = false;
  for (const file of message.attachments ?? []) {
    if (typeof file.filename === "string" && !file.filename.startsWith(PREFIX)) {
      file.filename = PREFIX + file.filename;
      changed = true;
    }
    if (((file.flags ?? 0) & IS_SPOILER) === 0) {
      file.flags = (file.flags ?? 0) | IS_SPOILER;
      changed = true;
    }
    if (!file.is_spoiler) {
      file.is_spoiler = true;
      changed = true;
    }
  }
  return changed;
}

function learn(channel: Partial<Phoenix.Channel> | null | undefined) {
  if (!channel?.id) return;
  channels.set(channel.id, { nsfw: !!channel.nsfw, parent: channel.parent_id ?? null });
}

void phoenix.stores
  .sql<{ id: string; nsfw: number | null; parent: string | null }>(
    `SELECT substr(k, 22) AS id, json_extract(v, '$.nsfw') AS nsfw, json_extract(v, '$.parent_id') AS parent
       FROM channels`,
  )
  .then((rows) => {
    for (const row of rows) {
      const id = unpad(row.id);
      if (!channels.has(id)) channels.set(id, { nsfw: !!row.nsfw, parent: row.parent });
    }
  })
  .catch((error) => phoenix.log.warn("reading channels failed", error));

const { gateway } = phoenix;
for (const sig of [gateway["channelCreate"], gateway["channelUpdate"], gateway["threadCreate"], gateway["threadUpdate"]]) {
  if (sig) phoenix.on(sig, (channel) => learn(channel as Phoenix.Channel));
}
phoenix.on(gateway.guildCreate, (guild) => {
  for (const channel of guild.channels ?? []) learn(channel);
  const threads = (guild as { threads?: Phoenix.Channel[] }).threads;
  for (const thread of threads ?? []) learn(thread);
});

const cover = (message: Phoenix.GatewayMessage) => {
  if (message.attachments?.length && shouldBlur(message.channel_id)) spoil(message);
};
phoenix.hook(gateway.messageCreate, { before: cover });
phoenix.hook(gateway.messageUpdate, { before: cover });

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathSuffix: "/messages" }, (res) => {
  if (res.status !== 200) return;
  const channelId = /^\/channels\/(\d+)\/messages/.exec(res.path)?.[1];
  if (!channelId || !shouldBlur(channelId)) return;
  const messages = res.json<Phoenix.Message[]>();
  if (!Array.isArray(messages)) return;
  let changed = false;
  for (const message of messages) changed = spoil(message) || changed;
  return changed ? { body: messages } : undefined;
});

expose("blur-nsfw", {
  shouldBlur,
  spoil,
  learn,
  channel: (id: string) => channels.get(id),
});
