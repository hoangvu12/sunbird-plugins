// @description Pause a server's invites indefinitely from its context menu, a port of Vencord's PauseInvitesForever
// @version 1.0.0
// @author ported from Vencord (Dolfies, amia)

import { expose } from "../../../lib/expose";

// Vencord adds "Pause Indefinitely" to Discord's pause-invites sheet. Phoenix has no hook in that
// sheet, so this is an item in the server context menu, shown where Phoenix's cache says you can
// manage the server (owner, Administrator or Manage Server; Vencord checks Manage Roles) and
// invites are not paused. It asks first, then reads the server's current features from Discord
// and adds INVITES_DISABLED, as Vencord does. Turn invites back on in Discord's own settings.

const ADMINISTRATOR = 1n << 3n;
const MANAGE_GUILD = 1n << 5n;
const INVITES_DISABLED = "INVITES_DISABLED";

interface RoleLike {
  id: string;
  permissions: string;
}

interface GuildFacts {
  ownerId: string | null;
  features: string[];
  roles: RoleLike[];
  /// Your role ids there, `null` when the cache does not know your membership.
  myRoles: string[] | null;
}

/// Whether `me` may manage the server: owner, or a role (the @everyone role included) granting
/// Administrator or Manage Server.
function canManage(guildId: string, facts: GuildFacts, me: string): boolean {
  if (facts.ownerId === me) return true;
  if (!facts.myRoles) return false;
  const mine = new Set([guildId, ...facts.myRoles]);
  let permissions = 0n;
  for (const role of facts.roles) {
    if (!mine.has(role.id)) continue;
    try {
      permissions |= BigInt(role.permissions);
    } catch {
      // A malformed permission string grants nothing.
    }
  }
  return (permissions & (ADMINISTRATOR | MANAGE_GUILD)) !== 0n;
}

const showFor = (guildId: string, facts: GuildFacts | undefined, me: string | null) =>
  !!facts && !!me && !facts.features.includes(INVITES_DISABLED) && canManage(guildId, facts, me);

const unpad = (id: string) => id.replace(/^0+/, "") || "0";
const json = <T>(text: string | null | undefined, fallback: T): T => {
  try {
    return text ? (JSON.parse(text) as T) : fallback;
  } catch {
    return fallback;
  }
};

const guilds = new Map<string, GuildFacts>();
let me: string | null = null;
let loading = false;
let stale = true;

/// Reads every server's owner, features and roles, and your roles, from Phoenix's cache.
async function load() {
  if (loading) return;
  loading = true;
  stale = false;
  try {
    me ??= (await phoenix.discord.me())?.id ?? null;
    const rows = await phoenix.stores.sql<{ g: string; owner: string | null; features: string | null; roles: string | null }>(
      `SELECT substr(k, 1, 20) AS g,
              CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner,
              json_extract(v, '$.properties.features') AS features,
              json_extract(v, '$.roles') AS roles
         FROM guilds`,
    );
    const members = await phoenix.stores.sql<{ g: string; roles: string | null }>(
      `SELECT j.key AS g, json_extract(j.value, '$.roles') AS roles
         FROM meta, json_each(meta.v) j WHERE meta.k = 'my_members'`,
    );
    const myRoles = new Map(members.map((m) => [unpad(String(m.g)), json<string[] | null>(m.roles, null)]));
    guilds.clear();
    for (const row of rows) {
      const id = unpad(row.g);
      guilds.set(id, {
        ownerId: row.owner,
        features: json<string[]>(row.features, []),
        roles: json<RoleLike[]>(row.roles, []),
        myRoles: myRoles.get(id) ?? null,
      });
    }
  } catch (error) {
    phoenix.log.warn("reading servers from the cache failed", error);
  } finally {
    loading = false;
    if (stale) void load();
  }
}

function markStale() {
  stale = true;
  void load();
}

void load();
for (const sig of [
  phoenix.gateway.guildCreate,
  phoenix.gateway.guildUpdate,
  phoenix.gateway.guildDelete,
  phoenix.gateway.guildRoleCreate,
  phoenix.gateway.guildRoleUpdate,
  phoenix.gateway.guildRoleDelete,
]) {
  if (sig) phoenix.on(sig as Phoenix.Sig<unknown>, markStale);
}
const memberUpdate = phoenix.gateway.guildMemberUpdate;
if (memberUpdate) {
  phoenix.on(memberUpdate, (payload) => {
    if ((payload as { user?: { id?: string } } | null)?.user?.id === me) markStale();
  });
}

async function pause(guildId: string) {
  const picked = await phoenix.ui.choose({
    title: "Pause invites forever",
    message:
      "No one will be able to join this server with an invite until you turn invites back on in the server's settings.",
    options: [{ label: "Pause invites", danger: true }, "Cancel"],
  });
  if (picked !== 0) return;
  // The cache may lag behind, and the PATCH replaces the whole feature list.
  const current = await phoenix.discord.get(`/guilds/${guildId}`);
  if (!current.ok) {
    phoenix.ui.toast(`Could not read the server (${current.status})`);
    return;
  }
  const features = current.json<{ features?: string[] }>().features;
  if (!Array.isArray(features)) {
    phoenix.ui.toast("Could not read the server's features");
    return;
  }
  if (features.includes(INVITES_DISABLED)) {
    phoenix.ui.toast("Invites are already paused");
    return;
  }
  const res = await phoenix.discord.patch(`/guilds/${guildId}`, { features: [...features, INVITES_DISABLED] });
  phoenix.ui.toast(res.ok ? "Invites paused" : `Could not pause invites (${res.status})`);
  if (res.ok) markStale();
}

const guildMenu = phoenix.ui.menus?.guild;
if (guildMenu && phoenix.ui.addContextMenuItem) {
  phoenix.ui.addContextMenuItem({
    menu: guildMenu,
    label: "Pause Invites Forever",
    icon: "res://ic_mana_settings_circle",
    danger: true,
    visible: ({ guildId }) => showFor(guildId, guilds.get(guildId), me),
    onPress: ({ guildId }) =>
      void pause(guildId).catch((error) => {
        phoenix.log.warn("pausing invites failed", error);
        phoenix.ui.toast("Could not pause invites");
      }),
  });
} else {
  phoenix.log.warn("this runtime has no server context menu");
}

expose("pause-invites-forever", {
  canManage,
  showFor: (guildId: string) => showFor(guildId, guilds.get(guildId), me),
  facts: (guildId: string) => guilds.get(guildId),
});
