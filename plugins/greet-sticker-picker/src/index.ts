// @description Choose which sticker the "Wave to say hi!" button sends, a port of Vencord's GreetStickerPicker
// @version 1.0.0
// @author ported from Vencord (Ven)

import { expose } from "../../../lib/expose";

// Vencord opens a menu on right-clicking the wave button. Phoenix's wave button has no menu, so
// the sticker is picked in settings, and the greet Phoenix posts to `/channels/:id/greet` has its
// sticker swapped on the way out. Vencord's "normal message" mode and multi-greet send a regular
// message with up to 3 stickers instead of a greet; they would have to drop Phoenix's request and
// post another, and are left out. Discord allows one sticker per greet.

// Vencord reads this list from Discord's web bundle. These are the greeting stickers of Discord's
// standard packs, from `GET /sticker-packs`; Desktop Phoenix keeps no such list in its binary.
const GREET_STICKERS = [
  { id: "749054660769218631", label: "Wumpus" },
  { id: "751606379340365864", label: "Nelly" },
  { id: "754108890559283200", label: "Clyde" },
  { id: "781291131828699156", label: "Choco" },
  { id: "783787234091466793", label: "Phibi" },
  { id: "816086581509095424", label: "Doggo (Heya)" },
  { id: "816087792291282944", label: "Doggo (Sup)" },
] as const;

const settings = phoenix.settings.define({
  sticker: {
    type: "select",
    title: "Greet sticker",
    description: "Sent by the wave button in new DMs and under join messages",
    options: [{ value: "", label: "Random (Discord's choice)" }, ...GREET_STICKERS.map((s) => ({ value: s.id, label: s.label }))],
    default: "",
  },
  custom: {
    type: "text",
    title: "Custom sticker id",
    description: "Used instead of the choice above when set. Discord may refuse stickers that are not greet stickers",
    default: "",
  },
});

/// The sticker id to greet with, or null to leave Phoenix's.
function chosen(sticker: string = settings.sticker, custom: string = settings.custom): string | null {
  const id = custom.trim();
  if (/^\d{17,20}$/.test(id)) return id;
  return sticker || null;
}

interface GreetBody {
  sticker_ids?: string[];
  [key: string]: unknown;
}

/// `body` with its sticker swapped for `sticker`, or null when nothing changes.
function rewrite(body: GreetBody | null, sticker: string | null): GreetBody | null {
  if (!body || !sticker || !Array.isArray(body.sticker_ids)) return null;
  if (body.sticker_ids.length === 1 && body.sticker_ids[0] === sticker) return null;
  return { ...body, sticker_ids: [sticker] };
}

phoenix.discord.onRequest({ method: "POST", pathPrefix: "/channels/", pathSuffix: "/greet" }, (req) => {
  const next = rewrite(req.json<GreetBody>(), chosen());
  return next ? { body: next } : undefined;
});

expose("greet-sticker-picker", { chosen, rewrite, stickers: GREET_STICKERS });
