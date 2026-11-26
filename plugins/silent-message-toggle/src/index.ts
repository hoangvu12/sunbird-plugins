// @description A message box button that sends your next messages silently, a port of Vencord's SilentMessageToggle
// @version 1.0.0
// @author ported from Vencord (Nuckyz, CatNoir)

import { expose } from "../../../lib/expose";

// Vencord prefixes the text with `@silent `, which Discord's web client turns into the flag. Here
// the message POST gets SUPPRESS_NOTIFICATIONS itself, so the text is left alone. Vencord's toggle
// lives in each channel's message box and resets when it remounts; Phoenix has one button, so
// without "Keep on across channels" the toggle belongs to the channel it was turned on in, and a
// message sent elsewhere goes out normally and turns it off. A multipart POST (files sent in the
// same request) has no JSON body to flag and goes out normally.

const SUPPRESS_NOTIFICATIONS = 1 << 12;

const settings = phoenix.settings.define({
  persistState: {
    type: "switch",
    title: "Keep on across channels",
    description: "Whether the toggle stays on when you change channels",
    default: false,
    onChange(value) {
      if (!value) setEnabled(null);
    },
  },
  autoDisable: {
    type: "switch",
    title: "Turn off after sending",
    description: "Turns the toggle off again after one silent message",
    default: true,
  },
});

/// The channel the toggle was turned on in, `"*"` when it was turned on without one, or `null`
/// while it is off.
let enabledIn: string | null = null;

const button = phoenix.ui.addComposerButton({
  icon: "res://ic_mana_chat_notification",
  label: "Enable Silent Message",
  onPress({ channelId }) {
    setEnabled(enabledIn ? null : (channelId ?? "*"));
    phoenix.ui.toast(enabledIn ? "Silent messages on" : "Silent messages off");
  },
});

function setEnabled(channel: string | null) {
  enabledIn = channel;
  button.update(
    channel
      ? { label: "Disable Silent Message", tint: 0xfff23f43 }
      : { label: "Enable Silent Message", tint: null },
  );
}

/// Whether a message sent to `channelId` goes silent, given the toggle's channel.
function applies(enabled: string | null, channelId: string, persist: boolean): boolean {
  if (!enabled) return false;
  return persist || enabled === "*" || enabled === channelId;
}

/// The message POST body with SUPPRESS_NOTIFICATIONS set, or null when it is not a JSON body.
function withSilentFlag(payload: Phoenix.SendPayload | null): Phoenix.SendPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const flags = typeof payload.flags === "number" ? payload.flags : 0;
  return { ...payload, flags: flags | SUPPRESS_NOTIFICATIONS };
}

phoenix.discord.onRequest({ method: "POST", pathPrefix: "/channels/", pathSuffix: "/messages" }, (req) => {
  if (!enabledIn) return;
  const channelId = /^\/channels\/(\d+)\/messages$/.exec(req.path)?.[1];
  if (!channelId) return;
  if (!applies(enabledIn, channelId, settings.persistState)) {
    // The message box this was armed in is gone, as Vencord's would be.
    setEnabled(null);
    return;
  }
  const payload = withSilentFlag(req.json<Phoenix.SendPayload>());
  if (!payload) return;
  if (settings.autoDisable) setEnabled(null);
  return { body: payload };
});

expose("silent-message-toggle", {
  applies,
  withSilentFlag,
  state: () => enabledIn,
});
