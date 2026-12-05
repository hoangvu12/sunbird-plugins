// @description Shows a crown next to the server owner in the member list even where Discord hides it, a port of Vencord's ForceOwnerCrown
// @version 1.1.0
// @author ported from Vencord (D3SOX, Nickyux)
// @permissions gateway

// Vencord turns on Discord's own crown where Discord hides it. Phoenix has no hook on it, so this
// draws a crown as a member decoration, from the owner id in Phoenix's guild cache, and only in
// servers where Discord hides its own: those with a hoisted role holding Administrator, whose
// group lists the owner without the crown.

/// Discord's owner crown color.
const GOLD = 0xfff0b232;
const CROWN =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" ' +
  'd="M5 18h14l1.5-9-4.5 3.5L12 6l-4 6.5L3.5 9 5 18Zm0 2h14v1.5H5V20Z"/></svg>';
const ADMINISTRATOR = 8n;

const pad = (id: string) => id.padStart(20, "0");

interface Owner {
  id: string | null;
  /// Whether Discord draws its own crown for `id`.
  shown: boolean;
}

interface RoleLike {
  hoist?: boolean;
  permissions?: string | number;
}

/// Guild id to its owner, `null` when the cache does not know the server.
const owners = new Map<string, Owner | null>();
const pending = new Set<string>();
let remover: Phoenix.Remover | undefined;

function hidesCrown(roles: RoleLike[]): boolean {
  return roles.some((role) => {
    if (!role?.hoist) return false;
    try {
      return (BigInt(role.permissions ?? 0) & ADMINISTRATOR) !== 0n;
    } catch {
      return false;
    }
  });
}

function parseRoles(text: string | null): RoleLike[] {
  if (!text) return [];
  try {
    const roles: unknown = JSON.parse(text);
    return Array.isArray(roles) ? (roles as RoleLike[]) : [];
  } catch {
    return [];
  }
}

function ownerOf(guildId: string): Owner | null | undefined {
  if (owners.has(guildId)) return owners.get(guildId);
  if (pending.has(guildId)) return undefined;
  pending.add(guildId);
  phoenix.stores
    .sql<{ owner: string | null; roles: string | null }>(
      `SELECT CAST(json_extract(v, '$.properties.owner_id') AS TEXT) AS owner,
              json_extract(v, '$.roles') AS roles
         FROM guilds WHERE k = ?`,
      pad(guildId),
    )
    .then((rows) => {
      const row = rows[0];
      owners.set(guildId, row ? { id: row.owner, shown: !hidesCrown(parseRoles(row.roles)) } : null);
      pending.delete(guildId);
      // Only the owner's row changes, and it is not known which user that was asked for.
      const owner = owners.get(guildId)?.id;
      if (owner) remover?.update?.(owner);
    })
    .catch((error) => {
      pending.delete(guildId);
      phoenix.log.warn("reading a server from the cache failed", error);
    });
  return undefined;
}

const add = phoenix.ui.addMemberDecoration;
if (add) {
  remover = add({
    render({ userId, guildId }: { userId: string; guildId?: string | null }) {
      if (!guildId) return null;
      const owner = ownerOf(guildId);
      if (!owner || owner.shown || owner.id !== userId) return null;
      return { text: "👑", color: GOLD, icons: [{ svg: CROWN, color: GOLD }] };
    },
  });
} else {
  phoenix.log.warn("this runtime has no member decorations");
}

/// Forgets `guildId` and redraws its old and new owner.
function forget(guildId: string | undefined, newOwner?: string) {
  if (!guildId) return;
  const before = owners.get(guildId)?.id;
  owners.delete(guildId);
  if (before) remover?.update?.(before);
  if (newOwner && newOwner !== before) remover?.update?.(newOwner);
}

// Ownership transfers arrive as server updates, and a role's hoist or permissions decide whether
// Discord shows its own crown.
const guildUpdate = phoenix.gateway.guildUpdate;
if (guildUpdate) {
  phoenix.hook(guildUpdate, {
    after: (payload) => {
      const guild = payload as { id?: string; owner_id?: string } | null;
      forget(guild?.id, guild?.owner_id);
    },
  });
}
for (const sig of [
  phoenix.gateway.guildRoleCreate,
  phoenix.gateway.guildRoleUpdate,
  phoenix.gateway.guildRoleDelete,
]) {
  if (sig) {
    phoenix.on(sig as Phoenix.Sig<unknown>, (payload) => {
      forget((payload as { guild_id?: string } | null)?.guild_id);
    });
  }
}
