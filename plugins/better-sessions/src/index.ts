// @description Exact last-used times, custom names and new-login alerts for your sessions, a port of Vencord's BetterSessions
// @version 1.0.0
// @author ported from Vencord (amia)

import { expose } from "../../../lib/expose";

// Vencord redraws Discord's Devices page. Phoenix has no hook into that page, so this plugin keeps
// its own Sessions page (a button on its settings page) and names sessions from a text setting.
// When Phoenix's own Devices page loads `/auth/sessions` through the hooked transport, the custom
// names are written into each session's location line as well.

const settings = phoenix.settings.define({
  open: {
    type: "button",
    title: "Show sessions",
    description: "Every logged-in session with its exact last use. Opening it marks new ones as seen",
    onPress: () => void showSessions().catch(fail),
  },
  names: {
    type: "text",
    multiline: true,
    title: "Session names",
    description: "One per line as `key = name`, with the key shown on the sessions page",
    default: "",
  },
  backgroundCheck: {
    type: "switch",
    title: "Check for new sessions in the background",
    description: "Notifies you when a new login appears",
    default: false,
  },
  checkInterval: {
    type: "number",
    title: "Check interval in minutes",
    description: "How often the background check runs, at least 1",
    default: 20,
  },
  namesInDevices: {
    type: "switch",
    title: "Show names in Discord's Devices page",
    description: "Puts the custom name and exact time in front of each session's location there",
    default: true,
  },
});

interface Session {
  id_hash: string;
  approx_last_used_time: string;
  client_info: { os: string; platform: string; location: string };
}

interface Saved {
  isNew: boolean;
}

type SavedSessions = Record<string, Saved>;

const KEY_LENGTH = 8;
const keyOf = (session: Session) => session.id_hash.slice(0, KEY_LENGTH);
const defaultName = (session: Session) => `${session.client_info.os} · ${session.client_info.platform}`;

/// `key = name` lines to a map from key to name. Keys are matched as prefixes of the id hash.
function parseNames(text: string): Map<string, string> {
  const names = new Map<string, string>();
  for (const line of text.split("\n")) {
    const match = /^\s*(\S+)\s*[=:]\s*(.+?)\s*$/.exec(line);
    if (match) names.set(match[1], match[2]);
  }
  return names;
}

function customName(session: Session, names: Map<string, string>): string | undefined {
  for (const [key, name] of names) if (session.id_hash.startsWith(key)) return name;
  return undefined;
}

function exactTime(iso: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? iso : date.toLocaleString();
}

/// The sessions in `sessions` that `saved` has not seen.
function unseen(sessions: Session[], saved: SavedSessions): Session[] {
  return sessions.filter((session) => !(session.id_hash in saved));
}

/// `saved` with `sessions` added (as `isNew` unless `quiet`) and sessions that are gone dropped.
function remember(sessions: Session[], saved: SavedSessions, quiet: boolean): SavedSessions {
  const next: SavedSessions = {};
  for (const session of sessions) {
    next[session.id_hash] = saved[session.id_hash] ?? { isNew: !quiet };
  }
  return next;
}

/// One block of text about `session` for the sessions page.
function describe(session: Session, names: Map<string, string>, saved?: Saved): string {
  const name = customName(session, names);
  const title = name ? `${name} (${defaultName(session)})` : defaultName(session);
  return [
    `${saved?.isNew ? "NEW · " : ""}${title}`,
    `Key ${keyOf(session)} · ${session.client_info.location || "unknown location"}`,
    `Last used ${exactTime(session.approx_last_used_time)}`,
  ].join("\n");
}

/// `session` as Phoenix's Devices page should show it, with the name in front of the location.
function decorate(session: Session, names: Map<string, string>): Session {
  const name = customName(session, names);
  const parts = [name, session.client_info.location, exactTime(session.approx_last_used_time)].filter(Boolean);
  return { ...session, client_info: { ...session.client_info, location: parts.join(" · ") } };
}

let account: string | null = null;
const storageKey = () => `sessions:${account ?? "unknown"}`;
// The locations before `namesInDevices` rewrote them, in case this plugin's own fetch is rewritten too.
const locations = new Map<string, string>();

async function loadAccount() {
  if (!account) account = (await phoenix.discord.me())?.id ?? null;
  return account;
}

async function fetchSessions(): Promise<Session[]> {
  const res = await phoenix.discord.get("/auth/sessions");
  if (!res.ok) throw new Error(`Discord returned ${res.status}`);
  const sessions = res.json<{ user_sessions?: Session[] }>().user_sessions ?? [];
  for (const session of sessions) {
    const location = locations.get(session.id_hash);
    if (location !== undefined) session.client_info.location = location;
  }
  return sessions;
}

/// Records `sessions`, and notifies about the ones not seen before. The first run for an account
/// only records, so installing the plugin doesn't announce every existing session.
function absorb(sessions: Session[]) {
  const saved = phoenix.storage.get<SavedSessions>(storageKey());
  if (saved) {
    for (const session of unseen(sessions, saved)) {
      const { os, platform, location } = session.client_info;
      phoenix.ui.notify({
        title: "BetterSessions: new session",
        body: `${os} · ${platform} · ${location}`,
        durationMs: 0,
      });
    }
  }
  phoenix.storage.set(storageKey(), remember(sessions, saved ?? {}, !saved));
}

let lastCheck = 0;
let checking = false;

async function check() {
  if (checking) return;
  checking = true;
  lastCheck = Date.now();
  try {
    if (!(await loadAccount())) return;
    absorb(await fetchSessions());
  } finally {
    checking = false;
  }
}

async function showSessions() {
  if (!(await loadAccount())) {
    phoenix.ui.toast("Your account has not loaded yet");
    return;
  }
  const sessions = await fetchSessions();
  absorb(sessions);
  const saved = phoenix.storage.get<SavedSessions>(storageKey()) ?? {};
  const names = parseNames(settings.names);
  sessions.sort((a, b) => Date.parse(b.approx_last_used_time) - Date.parse(a.approx_last_used_time));
  phoenix.ui.openPage({
    title: "Sessions",
    sections: [
      ...sessions.map((session) => ({ type: "text" as const, text: describe(session, names, saved[session.id_hash]) })),
      {
        type: "buttons",
        title: "Copy a key, to name the session in settings",
        buttons: sessions.map((session) => ({
          label: `${keyOf(session)} · ${customName(session, names) ?? defaultName(session)}`,
          icon: "message.actions.copy_text",
          onPress() {
            phoenix.ui.copy(keyOf(session));
            phoenix.ui.toast(`Copied ${keyOf(session)}`);
          },
        })),
      },
    ],
  });
  // Like Vencord, which clears the NEW badges once the Devices page has been seen.
  const seen: SavedSessions = {};
  for (const id of Object.keys(saved)) seen[id] = { isNew: false };
  phoenix.storage.set(storageKey(), seen);
}

function fail(error: unknown) {
  phoenix.log.error("sessions failed", error);
  phoenix.ui.toast("Could not load sessions, see the plugin log");
}

// Plugins have no timers, so the background check rides on gateway traffic.
const due = () => Date.now() - lastCheck >= Math.max(1, settings.checkInterval || 20) * 60_000;
phoenix.on(phoenix.gateway.messageCreate, () => {
  if (settings.backgroundCheck && due()) void check().catch((error) => phoenix.log.warn("session check failed", error));
});
// `discord.get` rejects until Phoenix has made a request of its own, so a failed first check is
// retried by the gateway listener above.
void check().catch(() => {
  lastCheck = 0;
});

phoenix.discord.onResponse({ method: "GET", pathPrefix: "/auth/sessions" }, (res) => {
  if (res.status !== 200 || !settings.namesInDevices) return;
  const body = res.json<{ user_sessions?: Session[] }>();
  if (!body?.user_sessions) return;
  for (const session of body.user_sessions) {
    if (!locations.has(session.id_hash)) locations.set(session.id_hash, session.client_info.location);
  }
  const names = parseNames(settings.names);
  body.user_sessions = body.user_sessions.map((session) => decorate(session, names));
  return { body };
});

expose("better-sessions", { parseNames, customName, unseen, remember, describe, decorate, check });
