// @description Shows a speaker icon next to people who are in a voice channel, a port of Vencord's UserVoiceShow
// @version 1.0.0
// @author ported from Vencord (Nuckyz, LordElias)

import { expose } from "../../../lib/expose";

// Vencord reads Discord's VoiceStateStore. Phoenix keeps no voice states in its cache, so this
// tracks them from the gateway: the guilds in READY and GUILD_CREATE, VOICE_STATE_UPDATE, and
// DM calls. A plugin turned on or reloaded after startup sees only the changes from then on.
// The icon is a member and header decoration; Vencord's profile placement, tooltip with the
// channel and its members, click to open or join, and the locked icon for channels you cannot
// see or join have no equivalent here.

const settings = phoenix.settings.define({
  showInMemberList: {
    type: "switch",
    title: "Show in the member list",
    description: "Next to each member's name, and in the DM list",
    default: true,
    onChange: (on) => sync("members", on),
  },
  showInMessages: {
    type: "switch",
    title: "Show in messages",
    description: "Next to each author's name",
    default: true,
    onChange: (on) => sync("headers", on),
  },
});

/// Discord's interactive-normal icon color.
const GRAY = 0xffb5bac1;

// Vencord's icons, from Discord's.
const SPEAKER =
  '<path d="M12 3a1 1 0 0 0-1-1h-.06a1 1 0 0 0-.74.32L5.92 7H3a1 1 0 0 0-1 1v8a1 1 0 0 0 1 1h2.92l4.28 4.68a1 1 0 0 0 .74.32H11a1 1 0 0 0 1-1V3ZM15.1 20.75c-.58.14-1.1-.33-1.1-.92v-.03c0-.5.37-.92.85-1.05a7 7 0 0 0 0-13.5A1.11 1.11 0 0 1 14 4.2v-.03c0-.6.52-1.06 1.1-.92a9 9 0 0 1 0 17.5Z"/>' +
  '<path d="M15.16 16.51c-.57.28-1.16-.2-1.16-.83v-.14c0-.43.28-.8.63-1.02a3 3 0 0 0 0-5.04c-.35-.23-.63-.6-.63-1.02v-.14c0-.63.59-1.1 1.16-.83a5 5 0 0 1 0 9.02Z"/>';
const MUTED =
  '<path d="m2.7 22.7 20-20a1 1 0 0 0-1.4-1.4l-20 20a1 1 0 1 0 1.4 1.4ZM10.8 17.32c-.21.21-.1.58.2.62V20H9a1 1 0 1 0 0 2h6a1 1 0 1 0 0-2h-2v-2.06A8 8 0 0 0 20 10a1 1 0 0 0-2 0c0 1.45-.52 2.79-1.38 3.83l-.02.02A5.99 5.99 0 0 1 12.32 16a.52.52 0 0 0-.34.15l-1.18 1.18ZM15.36 4.52c.15-.15.19-.38.08-.56A4 4 0 0 0 8 6v4c0 .3.03.58.1.86.07.34.49.43.74.18l6.52-6.52ZM5.06 13.98c.16.28.53.31.75.09l.75-.75c.16-.16.19-.4.08-.61A5.97 5.97 0 0 1 6 10a1 1 0 0 0-2 0c0 1.45.39 2.81 1.06 3.98Z"/>';
const DEAF =
  '<path d="M22.7 2.7a1 1 0 0 0-1.4-1.4l-20 20a1 1 0 1 0 1.4 1.4l20-20ZM17.06 2.94a.48.48 0 0 0-.11-.77A11 11 0 0 0 2.18 16.94c.14.3.53.35.76.12l3.2-3.2c.25-.25.15-.68-.2-.76a5 5 0 0 0-1.02-.1H3.05a9 9 0 0 1 12.66-9.2c.2.09.44.05.59-.1l.76-.76ZM20.2 8.28a.52.52 0 0 1 .1-.58l.76-.76a.48.48 0 0 1 .77.11 11 11 0 0 1-4.5 14.57c-1.27.71-2.73.23-3.55-.74a3.1 3.1 0 0 1-.17-3.78l1.38-1.97a5 5 0 0 1 4.1-2.13h1.86a9.1 9.1 0 0 0-.75-4.72ZM10.1 17.9c.25-.25.65-.18.74.14a3.1 3.1 0 0 1-.62 2.84 2.85 2.85 0 0 1-3.55.74.16.16 0 0 1-.04-.25l3.48-3.48Z"/>';

/// The member list fills the icon's box; headers get 20px of their 24px box, raised a little,
/// like platform-indicators.
const svg = (paths: string, header: boolean) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${header ? "-2.4 -1.15 28.8 28.8" : "0 0 24 24"}" fill="currentColor">${paths}</svg>`;

interface VoiceState {
  channelId: string;
  guildId: string | null;
  muted: boolean;
  deaf: boolean;
}

const states = new Map<string, VoiceState>();
/// Users whose decoration has been drawn, so only they are redrawn.
const drawn = new Set<string>();

type Icon = "speaker" | "muted" | "deaf";

/// Vencord's choice: deafened over muted over the plain speaker.
const iconOf = (state: VoiceState): Icon => (state.deaf ? "deaf" : state.muted ? "muted" : "speaker");
const key = (state?: VoiceState) => (state ? iconOf(state) : "");

interface RawVoiceState {
  user_id?: string;
  channel_id?: string | null;
  guild_id?: string | null;
  mute?: boolean;
  deaf?: boolean;
  self_mute?: boolean;
  self_deaf?: boolean;
}

/// The state a raw voice state leaves its user in, `null` when they left voice.
function parseVoiceState(raw: RawVoiceState, guildId: string | null = raw.guild_id ?? null): VoiceState | null {
  if (!raw.channel_id) return null;
  return {
    channelId: raw.channel_id,
    guildId,
    muted: !!(raw.mute || raw.self_mute),
    deaf: !!(raw.deaf || raw.self_deaf),
  };
}

function set(userId: string, next: VoiceState | null) {
  const before = states.get(userId);
  if (next) states.set(userId, next);
  else states.delete(userId);
  if (key(before) !== key(next ?? undefined) && drawn.has(userId)) update(userId);
}

function apply(raw: RawVoiceState | null | undefined, guildId?: string | null) {
  if (!raw?.user_id) return;
  const guild = guildId !== undefined ? guildId : (raw.guild_id ?? null);
  const next = parseVoiceState(raw, guild);
  // A leave from one guild says nothing about where the user went since.
  const current = states.get(raw.user_id);
  if (!next && current && current.guildId !== guild) return;
  set(raw.user_id, next);
}

function forget(match: (state: VoiceState) => boolean, keep = new Set<string>()) {
  for (const [userId, state] of [...states]) if (match(state) && !keep.has(userId)) set(userId, null);
}

/// A guild from READY or GUILD_CREATE, which may hold its id under `properties`.
function readGuild(guild: any) {
  const id = guild?.id ?? guild?.properties?.id ?? guild?.guild_id;
  if (!id || !Array.isArray(guild?.voice_states)) return;
  const present = new Set<string>();
  for (const raw of guild.voice_states as RawVoiceState[]) {
    if (raw?.user_id && raw.channel_id) present.add(raw.user_id);
    apply(raw, id);
  }
  forget((state) => state.guildId === id, present);
}

const on = (sig: Phoenix.Sig<unknown> | undefined, fn: (payload: any) => void) => sig && phoenix.on(sig, fn);
const { gateway } = phoenix;

on(gateway.ready, (p) => (p?.guilds ?? []).forEach(readGuild));
on(gateway.guildCreate, readGuild);
on(gateway.initialGuild, readGuild);
on(gateway.voiceStateUpdate, (p) => apply(p));
on(gateway.guildDelete, (p) => p?.id && forget((state) => state.guildId === p.id));
on(gateway.callCreate, (p) => {
  if (!p?.channel_id) return;
  const present = new Set<string>();
  for (const raw of (p.voice_states ?? []) as RawVoiceState[]) {
    if (raw?.user_id) present.add(raw.user_id);
    apply({ ...raw, channel_id: raw.channel_id ?? p.channel_id }, null);
  }
  forget((state) => state.channelId === p.channel_id, present);
});
on(gateway.callDelete, (p) => p?.channel_id && forget((state) => state.channelId === p.channel_id));

const removers: Partial<Record<"members" | "headers", Phoenix.Remover>> = {};
const update = (userId?: string) => Object.values(removers).forEach((r) => r.update?.(userId));

const ICONS: Record<Icon, { paths: string; text: string }> = {
  speaker: { paths: SPEAKER, text: "🔊" },
  muted: { paths: MUTED, text: "🔇" },
  deaf: { paths: DEAF, text: "🔇" },
};

const render =
  (header: boolean) =>
  ({ userId }: { userId: string }): Phoenix.Rendered => {
    if (drawn.size > 5000) drawn.clear();
    drawn.add(userId);
    const state = states.get(userId);
    if (!state) return null;
    const icon = ICONS[iconOf(state)];
    return { text: icon.text, color: GRAY, icons: [{ svg: svg(icon.paths, header), color: GRAY }] };
  };

function sync(where: "members" | "headers", enabled: boolean) {
  const current = removers[where];
  if (enabled && !current) {
    const add = where === "members" ? phoenix.ui.addMemberDecoration : phoenix.ui.addMessageHeaderDecoration;
    removers[where] = add?.({ render: render(where === "headers") });
    if (!add) phoenix.log.warn(`this runtime has no ${where === "members" ? "member" : "header"} decorations`);
  } else if (!enabled && current) {
    current();
    delete removers[where];
  }
}
sync("members", settings.showInMemberList);
sync("headers", settings.showInMessages);

expose("user-voice-show", {
  parseVoiceState,
  iconOf,
  states: () => Object.fromEntries(states),
});
