// @description Copies the download link of a voice message, a port of Vencord's VoiceDownload
// @version 1.0.0
// @author ported from Vencord (puv)

import { expose } from "../../../lib/expose";

// Vencord puts a download button on the voice message player, which opens the file in the
// browser. Phoenix has no hook on the player and plugins cannot open links, so this is an entry in
// the message menu that copies the link, re-signed first when Discord's signature has expired.

const IS_VOICE_MESSAGE = 1 << 13;

/// The audio files of a voice message, none for any other message.
function voiceFiles(message: Phoenix.Message | undefined): Phoenix.Attachment[] {
  if (!message || !((message.flags ?? 0) & IS_VOICE_MESSAGE)) return [];
  return (message.attachments ?? []).filter(
    (file) => file.waveform != null || file.duration_secs != null || (file.content_type ?? "").startsWith("audio/"),
  );
}

/// Whether a signed CDN link has expired by `now`. Its `ex` is the expiry in hex Unix seconds.
function expired(url: string, now = Date.now()): boolean {
  const ex = /[?&]ex=([0-9a-f]+)/i.exec(url)?.[1];
  return ex !== undefined && parseInt(ex, 16) * 1000 <= now + 60_000;
}

interface Refreshed {
  refreshed_urls?: { original: string; refreshed: string }[];
}

async function link(file: Phoenix.Attachment): Promise<string> {
  if (!expired(file.url)) return file.url;
  const res = await phoenix.discord.post("/attachments/refresh-urls", { attachment_urls: [file.url] });
  return (res.ok && res.json<Refreshed>().refreshed_urls?.[0]?.refreshed) || file.url;
}

async function copy(ctx: Phoenix.MessageContext) {
  const [file] = voiceFiles(ctx.message);
  if (!file) return;
  try {
    phoenix.ui.copy(await link(file));
    phoenix.ui.toast("Copied voice message link");
  } catch (error) {
    phoenix.log.warn("re-signing the voice message link failed", error);
    phoenix.ui.copy(file.url);
    phoenix.ui.toast("Copied voice message link, which may have expired");
  }
}

phoenix.ui.addMessageAction({
  label: "Copy Voice Message Link",
  icon: "res://ic_mana_browser_link",
  visible: (ctx) => voiceFiles(ctx.message).length > 0,
  onPress: (ctx) => void copy(ctx),
});

expose("voice-download", { voiceFiles, expired });
