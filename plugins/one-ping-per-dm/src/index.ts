// @description Only the first unread message in a DM pings you, a port of Vencord's OnePingPerDM
// @version 1.0.0
// @author ported from Vencord (ProffDea)

import { expose } from "../../../lib/expose";

// Vencord skips the sound and notification inside Discord's NotificationStore. Phoenix decides that
// in Rust, so this marks later messages SUPPRESS_NOTIFICATIONS, the flag `@silent` messages carry,
// before Phoenix handles them. The flag stays on the message in Phoenix's cache.
const SUPPRESS_NOTIFICATIONS = 1 << 12;
const DM = 1;
const GROUP_DM = 3;
// Phoenix keys channels `<guild>:<channel>`, zero-padded to 20 digits, with DMs under guild zero.
const DM_GUILD = "00000000000000000000";

const settings = phoenix.settings.define({
  channelToAffect: {
    type: "select",
    title: "DMs to affect",
    options: [
      { value: "both_dms", label: "Both" },
      { value: "user_dm", label: "User DMs" },
      { value: "group_dm", label: "Group DMs" },
    ],
    default: "both_dms",
  },
  allowMentions: {
    type: "switch",
    title: "Ping for @mentions",
    description: "Messages that mention you still ping, even when the DM is already unread",
    default: false,
  },
  allowEveryone: {
    type: "switch",
    title: "Ping for @everyone and @here",
    description: "Group DM messages with @everyone or @here still ping",
    default: false,
  },
});

interface Options {
  channelToAffect: string;
  allowMentions: boolean;
  allowEveryone: boolean;
}

/// Whether `message` should arrive silent. `unread` is whether its DM already held an unread
/// message from someone else when it came in.
function silence(
  message: Phoenix.GatewayMessage,
  unread: boolean,
  me: string | null,
  options: Options = settings,
): boolean {
  if (!unread) return false;
  const type = message.channel_type ?? types.get(message.channel_id);
  if (type !== DM && type !== GROUP_DM) return false;
  if (type === DM && options.channelToAffect === "group_dm") return false;
  if (type === GROUP_DM && options.channelToAffect === "user_dm") return false;
  if (options.allowMentions && me && message.mentions?.some((user) => user.id === me)) return false;
  if (options.allowEveryone && message.mention_everyone) return false;
  return true;
}

const unpad = (id: string) => id.replace(/^0+/, "") || "0";
const after = (a: string, b: string) => BigInt(a) > BigInt(b);

// DM channel id to the newest message seen since it was last read.
const unread = new Map<string, string>();
const types = new Map<string, number>();
let me: string | null = null;

void phoenix.discord.me().then((user) => {
  me = user?.id ?? null;
});

interface Row {
  c: string;
  t: number | null;
  last: string | null;
  rs: string | null;
  ack: string | null;
}

// A DM is unread when its newest message is past the ack. A DM with no ack is left counted as
// read, so the doubt goes to pinging.
void phoenix.stores
  .sql<Row>(
    `SELECT substr(ch.k, 22) AS c,
            json_extract(ch.v, '$.type') AS t,
            json_extract(ch.v, '$.last_message_id') AS last,
            json_extract(r.v, '$.last_message_id') AS rs,
            json_extract(r.v, '$.ack_message_id') AS ack
       FROM channels ch LEFT JOIN read_states r ON r.k = substr(ch.k, 22)
      WHERE substr(ch.k, 1, 20) = ?`,
    DM_GUILD,
  )
  .then((rows) => {
    for (const row of rows) {
      const id = unpad(row.c);
      if (row.t != null) types.set(id, row.t);
      const last = row.rs && row.last && after(row.rs, row.last) ? row.rs : row.last || row.rs;
      if (last && row.ack && after(last, row.ack) && !unread.has(id)) unread.set(id, last);
    }
  })
  .catch((error) => phoenix.log.warn("reading read states failed", error));

function read(channel: string, upTo?: string) {
  const newest = unread.get(channel);
  if (newest && (!upTo || !after(newest, upTo))) unread.delete(channel);
}

phoenix.hook(phoenix.gateway.messageCreate, {
  before(message) {
    if (message.guild_id) return;
    const channel = message.channel_id;
    if (me && message.author?.id === me) {
      unread.delete(channel);
      return;
    }
    const was = unread.has(channel);
    unread.set(channel, message.id);
    if (silence(message, was, me)) message.flags = (message.flags ?? 0) | SUPPRESS_NOTIFICATIONS;
  },
});

const ack = phoenix.gateway["messageAck"] as Phoenix.Sig<{ channel_id: string; message_id?: string }> | undefined;
if (ack) phoenix.on(ack, ({ channel_id, message_id }) => read(channel_id, message_id));

// Discord may not echo this session's own acks back over the gateway, so watch them go out too.
phoenix.discord.onRequest({ method: "POST", pathPrefix: "/channels/", pathSuffix: "/ack" }, (req) => {
  const match = /^\/channels\/(\d+)\/messages\/(\d+)\/ack/.exec(req.path);
  if (match) read(match[1], match[2]);
});
phoenix.discord.onRequest({ method: "POST", pathPrefix: "/read-states/ack-bulk" }, (req) => {
  const body = req.json<{ read_states?: { channel_id: string; message_id: string }[] }>();
  for (const state of body?.read_states ?? []) read(state.channel_id, state.message_id);
});

expose("one-ping-per-dm", {
  silence,
  unread: () => Object.fromEntries(unread),
});
