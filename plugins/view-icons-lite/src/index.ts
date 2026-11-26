// @description Copy full-size avatar and server icon URLs from the user and server context menus, a lite port of Vencord's ViewIcons
// @version 1.0.0
// @author ported from Vencord (Ven, TheKodeToad, Nuckyz, nyx)

import { expose } from "../../../lib/expose";

// Vencord opens these in Discord's image viewer and makes profile avatars and banners clickable.
// Phoenix has no image viewer for plugins yet, so the URLs are copied. User banners need a
// profile fetch and are left out, as are group DM icons, which Phoenix's channel menu does not
// cover.

const settings = phoenix.settings.define({
  format: {
    type: "select",
    title: "Image format",
    description: "For still images. Animated ones are always gif",
    options: [
      { value: "png", label: "png" },
      { value: "webp", label: "webp" },
      { value: "jpg", label: "jpg" },
    ],
    default: "png",
  },
  imgSize: {
    type: "select",
    title: "Image size",
    options: ["4096", "2048", "1024", "512", "256", "128"].map((n) => ({ value: n, label: n })),
    default: "4096",
  },
});

const CDN = "https://cdn.discordapp.com";
const pad = (id: string) => id.padStart(20, "0");

interface Options {
  format: string;
  size: string;
}

const current = (): Options => ({ format: settings.format, size: settings.imgSize });

/// A CDN image URL for `path` (no extension) with `hash`, animated hashes as gif.
function image(path: string, hash: string, options: Options = current()): string {
  const ext = hash.startsWith("a_") ? "gif" : options.format;
  return `${CDN}/${path}/${hash}.${ext}?size=${options.size}`;
}

/// The avatar Discord gives a user without one.
function defaultAvatar(userId: string, discriminator?: string): string {
  const index =
    discriminator && discriminator !== "0"
      ? Number(discriminator) % 5
      : Number((BigInt(userId) >> 22n) % 6n);
  return `${CDN}/embed/avatars/${index}.png`;
}

interface Picture {
  label: string;
  url: string;
}

/// Every picture of a user Phoenix has cached: global avatar, server avatar and banner,
/// and avatar decoration.
async function userPictures(userId: string, guildId: string | null, options: Options = current()): Promise<Picture[]> {
  const [user] = await phoenix.stores.sql<{ avatar: string | null; discriminator: string | null; deco: string | null }>(
    `SELECT json_extract(v, '$.avatar') AS avatar, json_extract(v, '$.discriminator') AS discriminator,
            json_extract(v, '$.avatar_decoration_data.asset') AS deco
       FROM users WHERE k = ?`,
    pad(userId),
  );
  const pictures: Picture[] = [];
  pictures.push({
    label: "Avatar",
    url: user?.avatar ? image(`avatars/${userId}`, user.avatar, options) : defaultAvatar(userId, user?.discriminator ?? undefined),
  });
  if (guildId) {
    const [member] = await phoenix.stores.sql<{ avatar: string | null; banner: string | null }>(
      `SELECT json_extract(v, '$.avatar') AS avatar, json_extract(v, '$.banner') AS banner
         FROM members WHERE k = ?`,
      `${pad(guildId)}:${pad(userId)}`,
    );
    if (member?.avatar) {
      pictures.push({ label: "Server Avatar", url: image(`guilds/${guildId}/users/${userId}/avatars`, member.avatar, options) });
    }
    if (member?.banner) {
      pictures.push({ label: "Server Banner", url: image(`guilds/${guildId}/users/${userId}/banners`, member.banner, options) });
    }
  }
  if (user?.deco) {
    pictures.push({ label: "Avatar Decoration", url: `${CDN}/avatar-decoration-presets/${user.deco}.png?size=${options.size}` });
  }
  return pictures;
}

async function guildPictures(guildId: string, options: Options = current()): Promise<Picture[]> {
  const [guild] = await phoenix.stores.sql<{ icon: string | null; banner: string | null; splash: string | null }>(
    `SELECT json_extract(v, '$.properties.icon') AS icon, json_extract(v, '$.properties.banner') AS banner,
            json_extract(v, '$.properties.splash') AS splash
       FROM guilds WHERE k = ?`,
    pad(guildId),
  );
  const pictures: Picture[] = [];
  if (guild?.icon) pictures.push({ label: "Icon", url: image(`icons/${guildId}`, guild.icon, options) });
  if (guild?.banner) pictures.push({ label: "Banner", url: image(`banners/${guildId}`, guild.banner, options) });
  if (guild?.splash) pictures.push({ label: "Invite Splash", url: image(`splashes/${guildId}`, guild.splash, options) });
  return pictures;
}

/// Copies the only picture, or the one picked when there are several.
async function copyOne(pictures: Picture[], none: string) {
  if (pictures.length === 0) return phoenix.ui.toast(none);
  let picked = 0;
  if (pictures.length > 1) {
    picked = await phoenix.ui.choose({
      title: "Copy URL",
      options: pictures.map((p) => ({ label: p.label, icon: "res://ic_mana_browser_link" })),
    });
    if (picked < 0) return;
  }
  phoenix.ui.copy(pictures[picked].url);
  phoenix.ui.toast(`Copied ${pictures[picked].label.toLowerCase()} URL`);
}

function run(task: Promise<unknown>) {
  task.catch((error) => {
    phoenix.log.warn("reading the cache failed", error);
    phoenix.ui.toast("Could not read the image URL");
  });
}

const menus = phoenix.ui.menus;
if (menus?.user) {
  phoenix.ui.addContextMenuItem?.({
    menu: menus.user,
    label: "Copy Avatar URL",
    icon: "res://ic_mana_browser_link",
    onPress: ({ userId, guildId }) => run(userPictures(userId, guildId).then((p) => copyOne(p, "No avatar"))),
  });
}
if (menus?.guild) {
  phoenix.ui.addContextMenuItem?.({
    menu: menus.guild,
    label: "Copy Icon URL",
    icon: "res://ic_mana_browser_link",
    onPress: ({ guildId }) =>
      run(guildPictures(guildId).then((p) => copyOne(p, "This server has no icon or banner"))),
  });
}
if (!menus) phoenix.log.warn("this runtime has no context menus");

expose("view-icons-lite", { image, defaultAvatar, userPictures, guildPictures });
