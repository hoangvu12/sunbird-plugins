// @description Copy a role's color and icon from the role context menu, a port of Vencord's BetterRoleContext
// @version 1.0.0
// @author ported from Vencord (Ven, goodbee, nightmaresan)

import { expose } from "../../../lib/expose";

// Vencord also adds "Edit Role" and "View Role Members", and opens the icon in Discord's image
// viewer. Phoenix has no image viewer for plugins, so the icon's URL is copied. The role menu gives
// only a role id, so roles are looked up across every cached server.

const settings = phoenix.settings.define({
  roleIconFileFormat: {
    type: "select",
    title: "Role icon file format",
    options: [
      { value: "png", label: "png" },
      { value: "webp", label: "webp" },
      { value: "jpg", label: "jpg" },
    ],
    default: "png",
  },
});

interface Role {
  id: string;
  guildId: string;
  color: number;
  /// Gradient roles: the primary color, then up to two more.
  colors: number[];
  icon: string | null;
  emoji: string | null;
}

interface Row {
  g: string;
  id: string;
  color: number | null;
  c1: number | null;
  c2: number | null;
  c3: number | null;
  icon: string | null;
  emoji: string | null;
}

const hex = (color: number) => `#${color.toString(16).padStart(6, "0")}`;

/// The color Vencord copies, `#rrggbb`, or null for a role without one. Gradient roles give their
/// primary color, like Discord's `colorString`.
function roleColor(role: Pick<Role, "color" | "colors">): string | null {
  const color = role.colors[0] || role.color;
  return color ? hex(color) : null;
}

function roleIconUrl(roleId: string, icon: string, format: string = settings.roleIconFileFormat): string {
  return `https://cdn.discordapp.com/role-icons/${roleId}/${icon}.${format}`;
}

function toRole(row: Row): Role {
  return {
    id: row.id,
    guildId: row.g.replace(/^0+/, "") || "0",
    color: row.color ?? 0,
    colors: [row.c1, row.c2, row.c3].filter((c): c is number => c != null && c !== 0),
    icon: row.icon,
    emoji: row.emoji,
  };
}

const QUERY = `SELECT g.k AS g,
         json_extract(r.value, '$.id') AS id,
         json_extract(r.value, '$.color') AS color,
         json_extract(r.value, '$.colors.primary_color') AS c1,
         json_extract(r.value, '$.colors.secondary_color') AS c2,
         json_extract(r.value, '$.colors.tertiary_color') AS c3,
         json_extract(r.value, '$.icon') AS icon,
         json_extract(r.value, '$.unicode_emoji') AS emoji
    FROM guilds g, json_each(g.v, '$.roles') r`;

/// Every cached role, so `visible` can answer synchronously. Refreshed on each press.
const roles = new Map<string, Role>();
let loaded = false;

async function loadAll() {
  const rows = await phoenix.stores.sql<Row>(QUERY);
  roles.clear();
  for (const row of rows) roles.set(row.id, toRole(row));
  loaded = true;
}

async function lookup(roleId: string): Promise<Role | null> {
  const rows = await phoenix.stores.sql<Row>(`${QUERY} WHERE json_extract(r.value, '$.id') = ?`, roleId);
  const role = rows[0] ? toRole(rows[0]) : null;
  if (role) roles.set(roleId, role);
  else roles.delete(roleId);
  return role;
}

void loadAll().catch((error) => phoenix.log.warn("reading roles failed", error));

/// Shown until the cache is read, and for roles it did not know then.
const maybe = (roleId: string, has: (role: Role) => boolean) => {
  const role = roles.get(roleId);
  return !loaded || !role || has(role);
};

function run(roleId: string, act: (role: Role) => void) {
  lookup(roleId)
    .then((role) => {
      if (role) act(role);
      else phoenix.ui.toast("This role is not in Phoenix's cache");
    })
    .catch((error) => {
      phoenix.log.warn("reading a role failed", error);
      phoenix.ui.toast("Could not read this role");
    });
}

const menu = phoenix.ui.menus?.role;
if (menu) {
  phoenix.ui.addContextMenuItem?.({
    menu,
    label: "Copy Role Color",
    icon: "message.actions.copy_text",
    visible: ({ roleId }) => maybe(roleId, (role) => roleColor(role) != null),
    onPress: ({ roleId }) =>
      run(roleId, (role) => {
        const color = roleColor(role);
        if (!color) return phoenix.ui.toast("This role has no color");
        phoenix.ui.copy(color);
        phoenix.ui.toast(`Copied ${color}`);
      }),
  });
  phoenix.ui.addContextMenuItem?.({
    menu,
    label: "Copy Role Icon URL",
    icon: "res://ic_mana_browser_link",
    visible: ({ roleId }) => maybe(roleId, (role) => !!role.icon || !!role.emoji),
    onPress: ({ roleId }) =>
      run(roleId, (role) => {
        if (role.icon) {
          phoenix.ui.copy(roleIconUrl(role.id, role.icon));
          phoenix.ui.toast("Copied role icon URL");
        } else if (role.emoji) {
          phoenix.ui.copy(role.emoji);
          phoenix.ui.toast(`This role's icon is the emoji ${role.emoji}, copied`);
        } else {
          phoenix.ui.toast("This role has no icon");
        }
      }),
  });
} else {
  phoenix.log.warn("this runtime has no role context menu");
}

expose("better-role-context", {
  roleColor,
  roleIconUrl,
  lookup,
  cached: () => ({ loaded, roles: roles.size }),
});
