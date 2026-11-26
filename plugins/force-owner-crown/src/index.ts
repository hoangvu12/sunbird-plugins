// @description Shows a crown next to the server owner in the member list even in large servers, a port of Vencord's ForceOwnerCrown
// @version 1.0.0
// @author ported from Vencord (D3SOX, Nickyux)

// Vencord turns on Discord's own crown, which large servers hide. Phoenix has no hook on it, so
// this draws a crown as a member decoration, from the owner id in Phoenix's guild cache.

/// Discord's owner crown color.
const GOLD = 0xfff0b232;
const CROWN =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" ' +
  'd="M5 18h14l1.5-9-4.5 3.5L12 6l-4 6.5L3.5 9 5 18Zm0 2h14v1.5H5V20Z"/></svg>';

const pad = (id: string) => id.padStart(20, "0");

/// Guild id to its owner's id, `null` when the cache does not know it.
const owners = new Map<string, string | null>();
const pending = new Set<string>();
let remover: Phoenix.Remover | undefined;

function ownerOf(guildId: string): string | null | undefined {
  if (owners.has(guildId)) return owners.get(guildId);
  if (pending.has(guildId)) return undefined;
  pending.add(guildId);
  phoenix.stores
    .sql<{ owner: string | null }>(
      `SELECT json_extract(v, '$.properties.owner_id') AS owner FROM guilds WHERE k = ?`,
      pad(guildId),
    )
    .then((rows) => {
      owners.set(guildId, rows[0]?.owner ?? null);
      pending.delete(guildId);
      // Only the owner's row changes, and it is not known which user that was asked for.
      const owner = owners.get(guildId);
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
    render({ userId, guildId }) {
      if (!guildId || ownerOf(guildId) !== userId) return null;
      return { text: "👑", color: GOLD, icons: [{ svg: CROWN, color: GOLD }] };
    },
  });
} else {
  phoenix.log.warn("this runtime has no member decorations");
}

// Ownership transfers arrive as server updates.
const guildUpdate = phoenix.gateway.guildUpdate;
if (guildUpdate) {
  phoenix.hook(guildUpdate, {
    after: (payload) => {
      const guild = payload as { id?: string; owner_id?: string } | null;
      if (!guild?.id) return;
      const before = owners.get(guild.id);
      owners.delete(guild.id);
      if (before) remover?.update?.(before);
      if (guild.owner_id && guild.owner_id !== before) remover?.update?.(guild.owner_id);
    },
  });
}
