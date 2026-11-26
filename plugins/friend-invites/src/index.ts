// @description Create, list and revoke friend invite links, a port of Vencord's FriendInvites
// @version 1.0.0
// @author ported from Vencord (afn, Dziurwa)

import { expose } from "../../../lib/expose";

// Vencord's form is three slash commands. Desktop Phoenix runs no plugin slash commands, so they
// are buttons on this plugin's settings page.

interface Invite {
  code: string;
  expires_at: string | null;
  uses?: number;
  max_uses?: number;
}

const link = (invite: Invite) => `https://discord.gg/${invite.code}`;

/// One line about `invite`, with the expiry in local time.
function describe(invite: Invite): string {
  const date = invite.expires_at ? new Date(invite.expires_at) : null;
  const expires = !date ? "never" : Number.isNaN(date.getTime()) ? invite.expires_at : date.toLocaleString();
  const uses = invite.max_uses ? `${invite.uses ?? 0}/${invite.max_uses}` : `${invite.uses ?? 0}`;
  return `${link(invite)} · expires ${expires} · used ${uses}`;
}

async function create() {
  const res = await phoenix.discord.post("/users/@me/invites", {});
  if (!res.ok) {
    phoenix.ui.toast(`Could not create an invite: Discord returned ${res.status}`);
    return;
  }
  const invite = res.json<Invite>();
  phoenix.ui.copy(link(invite));
  phoenix.ui.toast(`Copied ${link(invite)}`);
}

async function view() {
  const res = await phoenix.discord.get("/users/@me/invites");
  if (!res.ok) {
    phoenix.ui.toast(`Could not list invites: Discord returned ${res.status}`);
    return;
  }
  const invites = res.json<Invite[]>();
  if (invites.length === 0) {
    phoenix.ui.toast("You have no active friend invites");
    return;
  }
  phoenix.ui.openPage({
    title: "Friend invites",
    sections: [
      { type: "text", text: invites.map(describe).join("\n") },
      {
        type: "buttons",
        buttons: invites.map((invite) => ({
          label: `Copy ${invite.code}`,
          icon: "message.actions.copy_text",
          onPress() {
            phoenix.ui.copy(link(invite));
            phoenix.ui.toast("Copied");
          },
        })),
      },
    ],
  });
}

async function revoke() {
  const picked = await phoenix.ui.choose({
    title: "Revoke friend invites",
    message: "Every friend invite link you made stops working.",
    options: [{ label: "Revoke all", danger: true }, "Cancel"],
  });
  if (picked !== 0) return;
  const res = await phoenix.discord.delete("/users/@me/invites");
  phoenix.ui.toast(res.ok ? "All friend invites have been revoked" : `Discord returned ${res.status}`);
}

const run = (action: () => Promise<void>) => () =>
  void action().catch((error) => {
    phoenix.log.error("friend invites failed", error);
    phoenix.ui.toast("Friend invites failed, see the plugin log");
  });

phoenix.settings.define({
  create: {
    type: "button",
    title: "Create friend invite",
    description: "Makes a new invite link and copies it",
    onPress: run(create),
  },
  view: {
    type: "button",
    title: "View friend invites",
    onPress: run(view),
  },
  revoke: {
    type: "button",
    title: "Revoke all friend invites",
    onPress: run(revoke),
  },
});

expose("friend-invites", { describe });
