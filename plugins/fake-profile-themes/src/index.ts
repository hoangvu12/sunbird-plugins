// @description Profile theme colors hidden in the bio with invisible 3y3 text, a port of Vencord's FakeProfileThemes
// @version 1.0.0
// @author ported from Vencord (Alyxia, Remty)

import { expose } from "../../../lib/expose";

// Vencord swaps the colors Discord's profile store hands out. Phoenix loads profiles from
// `GET /users/:id/profile`, so this decodes the colors from the bio in that reply and writes them
// into `theme_colors`, for the global profile and the server profile alike. The color pickers and
// live preview become two hex fields and a button that copies the invisible text to paste in your
// bio. Whether Phoenix draws theme colors for profiles without Nitro is unverified.

const settings = phoenix.settings.define({
  nitroFirst: {
    type: "select",
    title: "Default color source if both are present",
    options: [
      { value: "nitro", label: "Nitro colors" },
      { value: "fake", label: "Fake colors" },
    ],
    default: "nitro",
  },
  primary: {
    type: "text",
    title: "Your primary color",
    description: "Hex, like #5865f2",
    default: "#000000",
  },
  accent: {
    type: "text",
    title: "Your accent color",
    description: "Hex, like #eb459e",
    default: "#000000",
  },
  copy: {
    type: "button",
    title: "Copy 3y3",
    description: "Copies the two colors as invisible text. Paste it anywhere in your bio",
    onPress: copyEncoded,
  },
});

/// `[#primary,#accent]` shifted into the invisible tag block, after a space.
function encode(primary: number, accent: number): string {
  const message = `[#${primary.toString(16).padStart(6, "0")},#${accent.toString(16).padStart(6, "0")}]`;
  const encoded = Array.from(message)
    .map((x) => x.codePointAt(0)!)
    .filter((x) => x >= 0x20 && x <= 0x7f)
    .map((x) => String.fromCodePoint(x + 0xe0000))
    .join("");
  return " " + encoded;
}

const DECODE = /\[#([a-fA-F0-9]{1,6}),#([a-fA-F0-9]{1,6})\]/;

/// The two colors hidden in `bio`, or null.
function decode(bio: string | null | undefined): [number, number] | null {
  if (bio == null) return null;
  let ascii = "";
  for (const ch of bio) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0xe0000 && cp <= 0xe007f) ascii += String.fromCodePoint(cp - 0xe0000);
  }
  const match = DECODE.exec(ascii);
  return match ? [parseInt(match[1], 16), parseInt(match[2], 16)] : null;
}

/// `#rrggbb`, `rrggbb` or `#rgb` as a number, or null.
function parseHex(text: string): number | null {
  let hex = text.trim().replace(/^#/, "");
  if (/^[0-9a-f]{3}$/i.test(hex)) hex = hex.replace(/./g, (c) => c + c);
  return /^[0-9a-f]{6}$/i.test(hex) ? parseInt(hex, 16) : null;
}

function copyEncoded() {
  const primary = parseHex(settings.primary);
  const accent = parseHex(settings.accent);
  if (primary === null || accent === null) {
    phoenix.ui.toast("Both colors must be hex, like #5865f2");
    return;
  }
  phoenix.ui.copy(encode(primary, accent));
  phoenix.ui.toast("Copied, paste it anywhere in your bio");
}

interface ThemedProfile {
  bio?: string | null;
  theme_colors?: number[] | null;
}

/// Sets `profile.theme_colors` from its bio, and says whether it changed.
function apply(profile: ThemedProfile | null | undefined, nitroFirst: boolean): boolean {
  if (!profile) return false;
  if (nitroFirst && profile.theme_colors?.length) return false;
  const colors = decode(profile.bio);
  if (!colors) return false;
  profile.theme_colors = colors;
  return true;
}

interface ProfileReply {
  user_profile?: ThemedProfile;
  guild_member_profile?: ThemedProfile | null;
}

/// Rewrites a `/users/:id/profile` reply in place, and says whether it changed.
function themeProfile(reply: ProfileReply, nitroFirst: boolean): boolean {
  const global = apply(reply.user_profile, nitroFirst);
  const guild = apply(reply.guild_member_profile, nitroFirst);
  return global || guild;
}

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/users/", pathSuffix: "/profile" }, (res) => {
  // A bio without the tag block's `[` has nothing to decode, so skip parsing most replies. JSON
  // may carry it raw or as an escaped surrogate pair.
  if (res.status !== 200 || !/\u{E005B}|\\udb40\\udc5b/iu.test(res.body)) return;
  const reply = res.json<ProfileReply>();
  if (!reply || !themeProfile(reply, settings.nitroFirst === "nitro")) return;
  return { body: reply };
});

expose("fake-profile-themes", { encode, decode, parseHex, themeProfile });
