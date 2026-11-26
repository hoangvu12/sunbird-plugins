// @description Shows usernames next to display names in chat, a port of Vencord's ShowMeYourName
// @version 2.0.0
// @author ported from Vencord (rini, TheKodeToad, rae)

// Vencord adds a second name to the message header. This draws it as header decoration text
// after the name Phoenix shows, read from Phoenix's user cache, so no payload is changed. The
// header decoration knows the author but not the server, so a server nickname cannot be
// compared: the username shows when it differs from the author's display name.

const settings = phoenix.settings.define({
  displayNames: {
    type: "switch",
    title: "Show display names in place of usernames",
    description: "For authors whose server nickname hides their display name",
    default: false,
    onChange: () => redraw(),
  },
  prefix: {
    type: "switch",
    title: "Prefix usernames with @",
    default: true,
    onChange: () => redraw(),
  },
});

/// Discord's muted text color.
const MUTED = 0xff949ba4;

interface CachedUser {
  username: string | null;
  global_name: string | null;
  bot: number | null;
}

const pad = (id: string) => id.padStart(20, "0");

/// User id to what the cache holds, `null` when it holds nothing.
const users = new Map<string, CachedUser | null>();
const pending = new Set<string>();
let remover: Phoenix.Remover | undefined;

function redraw(userId?: string) {
  remover?.update?.(userId);
}

function lookup(userId: string): CachedUser | null | undefined {
  if (users.has(userId)) return users.get(userId);
  if (pending.has(userId)) return undefined;
  pending.add(userId);
  phoenix.stores
    .sql<CachedUser>(
      `SELECT json_extract(v, '$.username') AS username,
              json_extract(v, '$.global_name') AS global_name,
              json_extract(v, '$.bot') AS bot
         FROM users WHERE k = ?`,
      pad(userId),
    )
    .then((rows) => {
      users.set(userId, rows[0] ?? null);
      pending.delete(userId);
      redraw(userId);
    })
    .catch((error) => {
      pending.delete(userId);
      phoenix.log.warn("reading a user from the cache failed", error);
    });
  return undefined;
}

function label(user: CachedUser): string | null {
  const username = user.username;
  if (!username || user.bot) return null;
  if (settings.displayNames) return user.global_name || null;
  if (user.global_name && user.global_name.toLowerCase() !== username.toLowerCase()) {
    return settings.prefix ? `@${username}` : username;
  }
  return null;
}

const add = phoenix.ui.addMessageHeaderDecoration;
if (add) {
  remover = add({
    render({ userId }) {
      const user = lookup(userId);
      const text = user && label(user);
      return text ? { spans: [{ text, color: MUTED }] } : null;
    },
  });
} else {
  phoenix.log.warn("this runtime has no message header decorations");
}
