// @description Rounds relative timestamps down, so 7.6 years reads "7 years" instead of "8 years", a port of Vencord's DontRoundMyTimestamps
// @version 1.0.0
// @author ported from Vencord (Lexi)

// Vencord sets moment's relativeTimeRounding to Math.floor. Desktop Phoenix formats relative times
// in Rust, with a port of moment's relativeTime, so the fork's tweak makes that round down: `<t:..:R>`
// timestamps, reminders, "Last played", "Active" in the forum browser and the other relative
// labels. The tweak turns off again when this plugin unloads.
const tweak = phoenix.tweaks?.dontRoundTimestamps;
if (tweak) {
  tweak.enable();
} else {
  phoenix.log.warn("this Discord build has no relative time patch, timestamps keep rounding");
}
