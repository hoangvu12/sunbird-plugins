// @description Trims leading indentation from code blocks, a port of Vencord's Unindent
// @version 1.0.0
// @author ported from Vencord (V)

import { expose } from "../../../lib/expose";

const settings = phoenix.settings.define({
  received: {
    type: "switch",
    title: "Unindent received messages",
    description: "Also trims code blocks in messages others send, as they arrive and as history loads",
    default: true,
  },
});

/// `str` without the indentation every line shares.
function unindent(str: string): string {
  // People cannot send tabs, the client turns them into spaces, but bots can.
  str = str.replace(/\t/g, "    ");
  const indents = str.match(/^ *(?=\S)/gm);
  const min = indents?.reduce((least, indent) => Math.min(least, indent.length), Infinity) ?? 0;
  if (!min || min === Infinity) return str;
  return str.replace(new RegExp(`^ {${min}}`, "gm"), "");
}

/// `content` with each multi-line code block unindented.
function unindentMessage(content: string): string {
  return content.replace(/```(.|\n)*?```/g, (block) => {
    const lines = block.split("\n");
    if (lines.length < 2) return block;
    let suffix = "";
    if (lines[lines.length - 1] === "```") suffix = lines.pop()!;
    return `${lines[0]}\n${unindent(lines.slice(1).join("\n"))}\n${suffix}`;
  });
}

/// Unindents `message` in place, and says whether anything changed.
function fix(message: { content?: string }): boolean {
  if (typeof message.content !== "string" || !message.content.includes("```")) return false;
  const next = unindentMessage(message.content);
  if (next === message.content) return false;
  message.content = next;
  return true;
}

phoenix.messages.onSend((text) => {
  if (!text.includes("```")) return;
  const next = unindentMessage(text);
  return next === text ? undefined : next;
});

phoenix.discord.onRequest({ method: "PATCH", pathPrefix: "/channels/", pathIncludes: "/messages/" }, (req) => {
  const payload = req.json<{ content?: string }>();
  return payload && fix(payload) ? { body: payload } : undefined;
});

// Phoenix fills the edit box from the message it stored, so your own messages show up unindented
// when edited. That is what an edit would send anyway.
const display = (message: Phoenix.GatewayMessage) => {
  if (settings.received) fix(message);
};
phoenix.hook(phoenix.gateway.messageCreate, { before: display });
phoenix.hook(phoenix.gateway.messageUpdate, { before: display });

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathSuffix: "/messages" }, (res) => {
  if (!settings.received || res.status !== 200 || !res.body.includes("```")) return;
  const messages = res.json<Phoenix.Message[]>();
  if (!Array.isArray(messages)) return;
  let changed = false;
  for (const message of messages) changed = fix(message) || changed;
  return changed ? { body: messages } : undefined;
});

expose("unindent", { unindent, unindentMessage });
