// @description Shows usernames next to nicknames in chat, a port of Vencord's ShowMeYourName
// @version 1.0.0
// @author ported from Vencord (rini, TheKodeToad, rae)

// Vencord renders a second span in the message header. Phoenix has no hook there, so this rewrites
// the name Phoenix draws (the member's nick, else the author's display name) in incoming message
// payloads. Nothing is sent to Discord. Your own messages are skipped, so your own nick stays as it
// is in places where you could edit and save it.

const settings = phoenix.settings.define({
  mode: {
    type: "select",
    title: "Mode",
    description: "How to show usernames and nicknames",
    options: [
      { value: "user-nick", label: "Username then nickname" },
      { value: "nick-user", label: "Nickname then username" },
      { value: "user", label: "Username only" },
      { value: "nick", label: "Nickname only" },
    ],
    default: "user-nick",
  },
  displayNames: {
    type: "switch",
    title: "Use display names in place of usernames",
    default: false,
  },
});

let me: string | null = null;
void phoenix.discord.me().then((user) => {
  me = user?.id ?? null;
});

function label(username: string, nick: string): string | null {
  const mode = settings.mode;
  if (mode === "nick") return null;
  if (mode === "user") return username === nick ? null : username;
  if (username.toLowerCase() === nick.toLowerCase()) return null;
  return mode === "user-nick" ? `${username} (${nick})` : `${nick} (${username})`;
}

function rename(message: { author?: Phoenix.User; member?: Phoenix.PartialGuildMember }) {
  const author = message.author;
  if (!author?.username || author.bot || author.system || author.id === me) return;
  // Webhook and system authors have discriminator "0000" and no real account to name.
  if (author.discriminator === "0000") return;
  const member = message.member;
  const nick = member?.nick || author.global_name || author.username;
  const username = settings.displayNames ? author.global_name || author.username : author.username;
  const next = label(username, nick);
  if (!next) return;
  if (member) member.nick = next;
  else author.global_name = next;
}

phoenix.hook(phoenix.gateway.messageCreate, { before: rename });
phoenix.hook(phoenix.gateway.messageUpdate, { before: rename });
