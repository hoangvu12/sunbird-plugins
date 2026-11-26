// @description Turns `HH:MM` in your messages into Discord timestamps, a port of Vencord's SendTimestamps
// @version 1.0.0
// @author ported from Vencord (V, GGTyler, Grzesiek11)

import { expose } from "../../../lib/expose";

// Vencord also has a date picker button in the message box. Desktop Phoenix has no message box
// buttons for plugins, so only the text shortcut is ported.
const settings = phoenix.settings.define({
  replaceMessageContents: {
    type: "switch",
    title: "Replace times in messages",
    description: "`12:00`, `3:51`, `17:59`, `12:00 AM` and `0:13PM`, backticks included, become a time in each reader's zone",
    default: true,
  },
});

const TIME = /`(\d{1,2}):(\d{2}) ?(AM|PM)?`/gi;

/// The next time `hours:minutes` comes around after `now`, as `<t:…:t>`. Dates are built from
/// numbers, as QuickJS parses only a few date string formats.
function timestamp(match: string, hours: string, minutes: string, meridiem: string | undefined, now = new Date()) {
  let h = Number(hours);
  const m = Number(minutes);
  if (m > 59) return match;
  if (meridiem) {
    if (h > 12) return match;
    h = (h % 12) + (meridiem.toUpperCase() === "PM" ? 12 : 0);
  } else if (h > 24) {
    return match;
  }
  const date = new Date(now.getTime());
  date.setHours(h, m, 0, 0);
  // Tomorrow is not always 24 hours away across a DST change, so step the date, not the time.
  if (now.getTime() > date.getTime()) date.setDate(date.getDate() + 1);
  return `<t:${Math.round(date.getTime() / 1000)}:t>`;
}

const replaceTimes = (text: string, now = new Date()) =>
  text.replace(TIME, (match, h, m, meridiem) => timestamp(match, h, m, meridiem, now));

phoenix.messages.onSend((text) => {
  if (!settings.replaceMessageContents || !text.includes("`")) return;
  const next = replaceTimes(text);
  return next === text ? undefined : next;
});

expose("send-timestamps", { replaceTimes });
