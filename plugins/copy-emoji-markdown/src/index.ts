// @description Copies a message's custom emoji as markdown like <:name:id>, a port of Vencord's CopyEmojiMarkdown
// @version 1.0.0
// @author ported from Vencord (HappyEnderman, Vishnya)

import { expose } from "../../../lib/expose";

// Vencord adds "Copy Emoji Markdown" to the emoji's own right-click menu. Phoenix has no menu on a
// single emoji, so this is an entry in the message menu that offers the custom emoji in the text
// and the reactions, picked with `choose` when there are several. Vencord's menu only appears on
// custom emoji too, so its "copy unicode" option has nothing to do here.

const settings = phoenix.settings.define({
  reactions: {
    type: "switch",
    title: "Include reactions",
    description: "Also offer the custom emoji people reacted with",
    default: true,
  },
});

interface CustomEmoji {
  name: string;
  id: string;
  animated: boolean;
}

const EMOJI = /<(a?):(\w+):(\d{17,20})>/g;

const markdown = (emoji: CustomEmoji) => `<${emoji.animated ? "a" : ""}:${emoji.name}:${emoji.id}>`;

/// The distinct custom emoji in `message`'s text, then in its reactions when `reactions` is set.
function customEmoji(message: Phoenix.Message | undefined, reactions = true): CustomEmoji[] {
  if (!message) return [];
  const found = new Map<string, CustomEmoji>();
  for (const [, animated, name, id] of (message.content ?? "").matchAll(EMOJI)) {
    if (!found.has(id)) found.set(id, { name, id, animated: animated === "a" });
  }
  if (reactions) {
    for (const { emoji } of message.reactions ?? []) {
      if (emoji.id && emoji.name && !found.has(emoji.id)) {
        // Vencord strips the `~1` suffix Discord adds to duplicate names.
        found.set(emoji.id, { name: emoji.name.replace(/~\d+$/, ""), id: emoji.id, animated: !!emoji.animated });
      }
    }
  }
  return [...found.values()];
}

async function copy(ctx: Phoenix.MessageContext) {
  const emoji = customEmoji(ctx.message, settings.reactions);
  let picked = emoji[0];
  if (emoji.length > 1) {
    const index = await phoenix.ui.choose({ title: "Copy emoji markdown", options: emoji.map((e) => `:${e.name}:`) });
    if (index < 0) return;
    picked = emoji[index];
  }
  if (!picked) return;
  phoenix.ui.copy(markdown(picked));
  phoenix.ui.toast("Success! Copied emoji markdown.");
}

phoenix.ui.addMessageAction({
  label: "Copy Emoji Markdown",
  icon: "message.actions.copy_text",
  visible: (ctx) => customEmoji(ctx.message, settings.reactions).length > 0,
  onPress: (ctx) =>
    void copy(ctx).catch((error) => {
      phoenix.log.error("copying emoji markdown failed", error);
      phoenix.ui.toast("Could not copy the emoji");
    }),
});

expose("copy-emoji-markdown", { customEmoji, markdown });
