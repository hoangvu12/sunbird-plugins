// @description Suppress or bring back the embeds of a message, a port of Vencord's UnsuppressEmbeds
// @version 1.0.0
// @author ported from Vencord (rad, HypedDomi)

import { expose } from "../../../lib/expose";

const SUPPRESS_EMBEDS = 1 << 2;

const suppressed = (message: Phoenix.Message) => ((message.flags ?? 0) & SUPPRESS_EMBEDS) !== 0;
const hasEmbeds = (message: Phoenix.Message) =>
  (message.embeds?.length ?? 0) > 0 ||
  (message.message_snapshots ?? []).some((snapshot) => (snapshot.message.embeds?.length ?? 0) > 0);

/// The flags that toggle `message`'s embeds.
const toggled = (flags: number) => flags ^ SUPPRESS_EMBEDS;

// Discord only lets the author or a member with Manage Messages change the flag, and answers 403
// otherwise. Vencord shows the entry to everyone too, so this leaves the check to Discord.
async function toggle(ctx: Phoenix.MessageContext) {
  const message = ctx.message;
  const channel = message?.channel_id ?? ctx.channelId;
  if (!message || !channel) {
    phoenix.ui.toast("Message is not cached");
    return;
  }
  const res = await phoenix.discord.patch(`/channels/${channel}/messages/${message.id}`, {
    flags: toggled(message.flags ?? 0),
  });
  if (!res.ok) phoenix.ui.toast(`Discord returned ${res.status}`);
}

phoenix.ui.addMessageAction({
  label: "Unsuppress embeds",
  icon: "res://ic_mana_image_spoiler",
  visible: (ctx) => !!ctx.message && suppressed(ctx.message),
  onPress: (ctx) => void toggle(ctx),
});

phoenix.ui.addMessageAction({
  label: "Suppress embeds",
  icon: "res://ic_mana_image_spoiler",
  danger: true,
  visible: (ctx) => !!ctx.message && !suppressed(ctx.message) && hasEmbeds(ctx.message),
  onPress: (ctx) => void toggle(ctx),
});

expose("unsuppress-embeds", { suppressed, hasEmbeds, toggled });
