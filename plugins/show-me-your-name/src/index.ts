// @description Shows usernames next to nicknames in chat, a port of Vencord's ShowMeYourName
// @version 2.1.0
// @author ported from Vencord (rini, TheKodeToad, rae)

// Vencord replaces the name in the message header. Phoenix's own name cannot be replaced, so this
// adds header decoration text after it, read from Phoenix's cache, and changes no payload. Phoenix
// draws the server nickname, else the display name, else the username. Vencord's modes map to:
// - "Username then nickname" and "Nickname then username": the username after the name, muted,
//   when it differs from the name Phoenix draws. The order cannot change.
// - "Username only": the same, in the name's own color.
// - "Nickname only": nothing, which is what Phoenix draws already.

const settings = phoenix.settings.define({
  mode: {
    type: "select",
    title: "Mode",
    description: "Phoenix always draws the nickname first; the username follows it",
    options: [
      { value: "user-nick", label: "Username then nickname" },
      { value: "nick-user", label: "Nickname then username" },
      { value: "user", label: "Username only" },
      { value: "nick", label: "Nickname only" },
    ],
    default: "user-nick",
    onChange: () => redraw(),
  },
  displayNames: {
    type: "switch",
    title: "Use display names in place of usernames",
    default: false,
    onChange: () => redraw(),
  },
  prefix: {
    type: "switch",
    title: "Prefix usernames with @",
    default: false,
    onChange: () => redraw(),
  },
});

/// Discord's muted text color.
const MUTED = 0xff949ba4;
const MAX_CACHED = 4000;

interface Names {
  username: string | null;
  global_name: string | null;
  nick: string | null;
}

const pad = (id: string) => id.padStart(20, "0");
const key = (guildId: string | null | undefined, userId: string) => `${guildId ?? ""}:${userId}`;

/// `guild:user` to the names the cache holds, `null` when it holds no such user.
const names = new Map<string, Names | null>();
const pending = new Set<string>();
let remover: Phoenix.Remover | undefined;

function redraw(userId?: string) {
  remover?.update?.(userId);
}

function lookup(guildId: string | null | undefined, userId: string): Names | null | undefined {
  const k = key(guildId, userId);
  if (names.has(k)) return names.get(k);
  if (pending.has(k)) return undefined;
  pending.add(k);
  phoenix.stores
    .sql<Names>(
      `SELECT json_extract(u.v, '$.username') AS username,
              json_extract(u.v, '$.global_name') AS global_name,
              (SELECT json_extract(m.v, '$.nick') FROM members m WHERE m.k = ?) AS nick
         FROM users u WHERE u.k = ?`,
      guildId ? `${pad(guildId)}:${pad(userId)}` : "",
      pad(userId),
    )
    .then((rows) => {
      if (names.size > MAX_CACHED) names.clear();
      names.set(k, rows[0] ?? null);
      pending.delete(k);
      redraw(userId);
    })
    .catch((error) => {
      pending.delete(k);
      phoenix.log.warn("reading a user from the cache failed", error);
    });
  return undefined;
}

function render(guildId: string | null | undefined, userId: string): Phoenix.Rendered {
  const mode = settings.mode;
  if (mode === "nick") return null;
  const found = lookup(guildId, userId);
  if (!found?.username) return null;
  const shown = found.nick || found.global_name || found.username;
  const name = settings.displayNames ? found.global_name || found.username : found.username;
  if (name.toLowerCase() === shown.toLowerCase()) return null;
  const text = settings.prefix ? `@${name}` : name;
  return { spans: [mode === "user" ? { text } : { text, color: MUTED }] };
}

const add = phoenix.ui.addMessageHeaderDecoration;
if (add) {
  remover = add({ render: ({ userId, guildId }) => render(guildId, userId) });
} else {
  phoenix.log.warn("this runtime has no message header decorations");
}

// Nickname and profile changes reach the cache with these, so read the names again after them.
interface MemberUpdate {
  guild_id?: string;
  user?: { id?: string };
}
const memberUpdate = phoenix.gateway.guildMemberUpdate;
if (memberUpdate) {
  phoenix.hook(memberUpdate, {
    after: (payload) => {
      const update = payload as MemberUpdate | null;
      const userId = update?.user?.id;
      if (!userId) return;
      for (const k of [...names.keys()]) if (k.endsWith(`:${userId}`)) names.delete(k);
      redraw(userId);
    },
  });
}
