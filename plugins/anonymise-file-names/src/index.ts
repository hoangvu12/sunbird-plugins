// @description Renames the files you upload, a port of Vencord's AnonymiseFileNames
// @version 1.0.0
// @author ported from Vencord (fawn)

import { expose } from "../../../lib/expose";

// Vencord renames each upload before it starts and adds a per-file toggle to the upload preview.
// Phoenix has no hook in that preview, so this renames every attachment in the request that posts
// the message, where Discord takes the name the file is shown with, and the toggle becomes the
// "Anonymise" switch.
const settings = phoenix.settings.define({
  enabled: {
    type: "switch",
    title: "Anonymise",
    description: "Rename attachments in messages you send",
    default: true,
  },
  method: {
    type: "select",
    title: "Method",
    options: [
      { value: "random", label: "Random characters" },
      { value: "consistent", label: "Consistent" },
      { value: "timestamp", label: "Timestamp" },
    ],
    default: "random",
  },
  randomisedLength: {
    type: "number",
    title: "Random characters length",
    default: 7,
  },
  consistent: {
    type: "text",
    title: "Consistent file name",
    default: "image",
  },
});

const CHARS = "0123456789bdfhjkmnpqrstvwxz";
const TAR = /\.tar\.\w+$/;
// Phoenix spoilers a file by prefixing its name, and the prefix must survive the rename.
const SPOILER = "SPOILER_";

interface Options {
  method: string;
  randomisedLength: number;
  consistent: string;
}

function anonymise(filename: string, options: Options = settings, now = Date.now()): string {
  const spoiler = filename.startsWith(SPOILER) ? SPOILER : "";
  const name = filename.slice(spoiler.length);
  const at = TAR.exec(name)?.index ?? name.lastIndexOf(".");
  const ext = at !== -1 ? name.slice(at) : "";
  let base: string;
  switch (options.method) {
    case "consistent":
      base = options.consistent || "image";
      break;
    case "timestamp":
      base = String(now);
      break;
    default: {
      const length = Math.min(Math.max(Math.round(options.randomisedLength) || 7, 1), 64);
      base = Array.from({ length }, () => CHARS[Math.floor(Math.random() * CHARS.length)]).join("");
    }
  }
  return spoiler + base + ext;
}

/// Renames each attachment of a message POST body, or returns null when there is nothing to do.
function rewrite(payload: Phoenix.SendPayload | null): Phoenix.SendPayload | null {
  if (!payload || !Array.isArray(payload.attachments) || payload.attachments.length === 0) return null;
  for (const attachment of payload.attachments) {
    if (typeof attachment.filename === "string") attachment.filename = anonymise(attachment.filename);
  }
  return payload;
}

phoenix.discord.onRequest({ method: "POST", pathPrefix: "/channels/", pathSuffix: "/messages" }, (req) => {
  if (!settings.enabled) return;
  const payload = rewrite(req.json<Phoenix.SendPayload>());
  return payload ? { body: payload } : undefined;
});

expose("anonymise-file-names", { anonymise, rewrite });
