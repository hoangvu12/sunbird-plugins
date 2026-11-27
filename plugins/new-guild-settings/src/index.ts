// @description Mutes new servers and changes their notification settings when you join, a port of Vencord's NewGuildSettings
// @version 1.0.0
// @author ported from Vencord (Glitch, Nuckyz, carince, Mopi, GabiRP)

import { expose } from "../../../lib/expose";

// Vencord applies the settings after Discord accepts an invite, after a non-lurking join, and when
// a join request is approved. Phoenix's joins are seen the same way here: the replies to its own
// `POST /invites/:code` and `PUT /guilds/:id/members/@me`, and GUILD_JOIN_REQUEST_UPDATE. Nothing
// else, like a GUILD_CREATE for a server not seen before, counts as a join, so a fresh cache
// never mutes every server. Each server is changed at most once an hour. "Show all channels"
// is left out: Vencord calls a Discord action there whose API shape is not known here.

const settings = phoenix.settings.define({
  guild: { type: "switch", title: "Mute the server", default: true },
  messages: {
    type: "select",
    title: "Server notification settings",
    options: [
      { value: "3", label: "Server default" },
      { value: "0", label: "All messages" },
      { value: "1", label: "Only @mentions" },
      { value: "2", label: "Nothing" },
    ],
    default: "3",
  },
  everyone: { type: "switch", title: "Suppress @everyone and @here", default: true },
  role: { type: "switch", title: "Suppress all role @mentions", default: true },
  highlights: { type: "switch", title: "Suppress highlights", default: true },
  events: { type: "switch", title: "Mute new events", default: true },
});

interface Options {
  guild: boolean;
  messages: string;
  everyone: boolean;
  role: boolean;
  highlights: boolean;
  events: boolean;
}

/// The guild settings PATCH body. `notify_highlights` 1 is "disabled"; Vencord sends 0 otherwise.
function settingsBody(options: Options = settings) {
  const body: Record<string, unknown> = {
    muted: options.guild,
    suppress_everyone: options.everyone,
    suppress_roles: options.role,
    mute_scheduled_events: options.events,
    notify_highlights: options.highlights ? 1 : 0,
  };
  if (options.messages !== "3") body.message_notifications = Number(options.messages);
  return body;
}

const SNOWFLAKE = /^\d{17,20}$/;
const RECENT_MS = 60 * 60 * 1000;
const applied = new Map<string, number>();

async function apply(guildId: string, why: string): Promise<boolean> {
  if (!SNOWFLAKE.test(guildId)) return false;
  const last = applied.get(guildId);
  if (last && Date.now() - last < RECENT_MS) return false;
  applied.set(guildId, Date.now());
  const res = await phoenix.discord.patch(`/users/@me/guilds/${guildId}/settings`, settingsBody());
  if (!res.ok) {
    phoenix.log.warn(`applying settings to a server after ${why} failed: ${res.status}`);
    return false;
  }
  phoenix.log.info(`applied settings to a server after ${why}`);
  return true;
}

function run(guildId: string | undefined, why: string) {
  if (!guildId) return;
  apply(guildId, why).catch((error) => phoenix.log.warn("applying server settings failed", error));
}

interface InviteAccept {
  type?: number;
  guild_id?: string;
  guild?: { id?: string };
  new_member?: boolean;
  join_request?: unknown;
}

/// The guild an accepted invite is for, and whether the reply says you just joined it: `null`
/// when it does not say, as for servers without a preview.
function joinedByInvite(reply: InviteAccept | null): { guildId: string; isNew: boolean | null } | undefined {
  if (!reply || reply.new_member === false || reply.join_request) return undefined;
  if (reply.type !== undefined && reply.type !== 0) return undefined;
  const guildId = reply.guild_id ?? reply.guild?.id;
  return guildId ? { guildId, isNew: reply.new_member ?? null } : undefined;
}

/// Without `new_member`, a server you just joined is one Phoenix has not cached yet, or cached
/// with a join time from the last few minutes.
async function joinedRecently(guildId: string): Promise<boolean> {
  const [row] = await phoenix.stores.sql<{ joined: number | null }>(
    `SELECT json_extract(v, '$.joined_at_ms') AS joined FROM guilds WHERE k = ?`,
    guildId.padStart(20, "0"),
  );
  if (!row) return true;
  return typeof row.joined === "number" && Date.now() - row.joined < 5 * 60 * 1000;
}

phoenix.discord.onResponse({ method: "POST", pathPrefix: "/invites/" }, (res) => {
  if (res.status < 200 || res.status >= 300) return;
  const joined = joinedByInvite(res.json<InviteAccept>());
  if (!joined) return;
  if (joined.isNew) return run(joined.guildId, "accepting an invite");
  joinedRecently(joined.guildId)
    .then((recent) => recent && run(joined.guildId, "accepting an invite"))
    .catch((error) => phoenix.log.warn("reading the server from the cache failed", error));
});

phoenix.discord.onResponse({ method: "PUT", pathPrefix: "/guilds/", pathSuffix: "/members/@me" }, (res) => {
  if (res.status < 200 || res.status >= 300 || /[?&]lurker=true/.test(res.path)) return;
  run(/^\/guilds\/(\d+)\/members\/@me/.exec(res.path)?.[1], "joining");
});

let me: string | null = null;
void phoenix.discord
  .me()
  .then((user) => (me = user?.id ?? null))
  .catch(() => {});

const joinRequests = phoenix.gateway.guildJoinRequestUpdate;
if (joinRequests) {
  phoenix.on(joinRequests, (payload) => {
    const update = payload as { guild_id?: string; status?: string; request?: { user_id?: string } } | null;
    if (update?.status === "APPROVED" && me && update.request?.user_id === me) {
      run(update.guild_id, "an approved join request");
    }
  });
}

const guildMenu = phoenix.ui.menus?.guild;
if (guildMenu) {
  phoenix.ui.addContextMenuItem?.({
    menu: guildMenu,
    label: "Apply NewGuildSettings",
    icon: "res://ic_mana_settings_circle",
    onPress: ({ guildId }) => {
      void phoenix.ui
        .choose({
          title: "Apply NewGuildSettings",
          message: "Change this server's notification settings to the ones set in NewGuildSettings?",
          options: ["Apply", "Cancel"],
        })
        .then(async (picked) => {
          if (picked !== 0) return;
          applied.delete(guildId);
          phoenix.ui.toast((await apply(guildId, "the menu")) ? "Applied" : "Could not change the settings");
        })
        .catch((error) => phoenix.log.warn("applying server settings failed", error));
    },
  });
}

expose("new-guild-settings", { settingsBody, joinedByInvite });
