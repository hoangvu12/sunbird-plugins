// @description Stops Discord from ending a DM call after 3 minutes alone and from moving you to the AFK channel when idle, a port of Vencord's DisableCallIdle
// @version 1.0.0
// @author ported from Vencord (Nuckyz)

// Vencord no-ops the call idle timer and the AFK idle handler. Desktop Phoenix runs both in Rust:
// CallIdleManager hangs up a DM or group call 3 minutes after you are left alone, unless an
// experiment keeps it, and guild_afk_timeout moves an idle user to the server's AFK channel or
// disconnects them. The fork's `phoenix.tweaks.disableCallIdle` answers "keep the call" and skips
// the AFK actions. The tweak turns off again when this plugin unloads.
const tweak = phoenix.tweaks?.disableCallIdle;
if (tweak) {
  tweak.enable();
} else {
  phoenix.log.warn("this Discord build has no call idle patch, idle calls still end");
}
