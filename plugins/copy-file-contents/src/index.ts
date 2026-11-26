// @description Copies the contents of a text file attachment, a port of Vencord's CopyFileContents
// @version 1.0.0
// @author ported from Vencord (Obsidian, Nuckyz)

import { expose } from "../../../lib/expose";

// Vencord adds a button to Discord's text file preview. Phoenix has no hook there, so this is an
// entry in the message menu that downloads the file and copies it.
const TEXT_TYPE = /^(text\/|application\/(json|ld\+json|xml|javascript|x-sh|x-python|toml|yaml|x-yaml|sql))/i;
const TEXT_NAME =
  /\.(txt|md|log|json|jsonc|js|mjs|cjs|ts|tsx|jsx|py|rs|go|c|h|cc|cpp|hpp|cs|java|kt|lua|rb|php|sh|bash|bat|ps1|yml|yaml|toml|ini|cfg|conf|xml|html|css|scss|csv|sql|diff|patch|nix|nu)$/i;
// Big files are left alone, as Vencord's button is disabled when the preview is truncated.
const MAX_BYTES = 1 << 20;

const isText = (file: Phoenix.Attachment) =>
  TEXT_TYPE.test(file.content_type ?? "") || TEXT_NAME.test(file.filename ?? "");

const textFiles = (message: Phoenix.Message | undefined) => (message?.attachments ?? []).filter(isText);

interface Refreshed {
  refreshed_urls?: { original: string; refreshed: string }[];
}

// The cached URL may have expired, and Discord signs a fresh one on request.
async function download(file: Phoenix.Attachment): Promise<string | null> {
  const res = await phoenix.fetch(file.url);
  if (res.ok) return res.text();
  const refresh = await phoenix.discord.post("/attachments/refresh-urls", { attachment_urls: [file.url] });
  const url = refresh.ok ? refresh.json<Refreshed>().refreshed_urls?.[0]?.refreshed : undefined;
  if (!url) return null;
  const again = await phoenix.fetch(url);
  return again.ok ? again.text() : null;
}

async function copy(ctx: Phoenix.MessageContext) {
  const files = textFiles(ctx.message);
  let file = files[0];
  if (files.length > 1) {
    const picked = await phoenix.ui.choose({ title: "Copy file contents", options: files.map((f) => f.filename) });
    if (picked < 0) return;
    file = files[picked];
  }
  if (!file) return;
  if (file.size > MAX_BYTES) {
    phoenix.ui.toast("File too large to copy");
    return;
  }
  try {
    const text = await download(file);
    if (text === null) {
      phoenix.ui.toast("Could not download the file");
      return;
    }
    phoenix.ui.copy(text);
    phoenix.ui.toast(`Copied ${file.filename}`);
  } catch (error) {
    phoenix.log.error("copying file contents failed", error);
    phoenix.ui.toast("Could not download the file");
  }
}

phoenix.ui.addMessageAction({
  label: "Copy file contents",
  icon: "message.actions.copy_text",
  visible: (ctx) => textFiles(ctx.message).length > 0,
  onPress: (ctx) => void copy(ctx),
});

expose("copy-file-contents", { isText, download });
