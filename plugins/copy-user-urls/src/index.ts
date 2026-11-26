// @description Adds "Copy User URL" to the user context menu, a port of Vencord's CopyUserURLs
// @version 1.0.0
// @author ported from Vencord (castdrian)

import { expose } from "../../../lib/expose";

const settings = phoenix.settings.define({
  angleBrackets: {
    type: "switch",
    title: "Wrap in <>",
    description: "Copies <https://discord.com/users/…> like Vencord, so a pasted link shows no embed",
    default: true,
  },
});

/// The profile link for `userId`, in angle brackets when `brackets` is set.
function userUrl(userId: string, brackets: boolean = settings.angleBrackets): string {
  const url = `https://discord.com/users/${userId}`;
  return brackets ? `<${url}>` : url;
}

const menu = phoenix.ui.menus?.user;
if (menu) {
  phoenix.ui.addContextMenuItem?.({
    menu,
    label: "Copy User URL",
    icon: "res://ic_mana_browser_link",
    onPress({ userId }) {
      phoenix.ui.copy(userUrl(userId));
      phoenix.ui.toast("Copied user URL");
    },
  });
} else {
  phoenix.log.warn("this runtime has no user context menu");
}

expose("copy-user-urls", { userUrl });
