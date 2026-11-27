// @description A user panel button next to mute and deafen that turns sharing your detected activity on and off, a port of Vencord's GameActivityToggle
// @version 1.0.1
// @author ported from Vencord (Nuckyz, RuukuLada)

import { expose } from "../../../lib/expose";

// The button flips `status.show_current_game` in the preloaded settings proto, the setting behind
// Phoenix's Settings → Activity Privacy → Share my activity switch, which Phoenix saves through
// the same PATCH. A PATCH resets the subfields of each top-level field it sends, so the plugin
// reads the current proto first and sends the whole `status` message back with only
// `show_current_game` changed, pinned to the data version it read. Vencord's right-click Spotify
// menu is not ported.

const PRELOADED = "/users/@me/settings-proto/1";
/// PreloadedUserSettings: `versions` 1 (`data_version` 3), `status` 11.
const VERSIONS = 1;
const DATA_VERSION = 3;
const STATUS = 11;
/// StatusSettings.show_current_game, a `google.protobuf.BoolValue` (default true).
const SHOW_CURRENT_GAME = 3;
const DANGER = 0xfff23f43;
/// Reads of the setting at startup before giving up, each after one of Phoenix's own requests.
const INITIAL_READS = 5;

const GAME =
  "M3.06 20.4q-1.53 0-2.37-1.065T.06 16.74l1.26-9q.27-1.8 1.605-2.97T6.06 3.6h11.88q1.8 0 3.135 1.17t1.605 2.97l1.26 9q.21 1.53-.63 2.595T20.94 20.4q-.63 0-1.17-.225T18.78 19.5l-2.7-2.7H7.92l-2.7 2.7q-.45.45-.99.675t-1.17.225Zm14.94-7.2q.51 0 .855-.345T19.2 12q0-.51-.345-.855T18 10.8q-.51 0-.855.345T16.8 12q0 .51.345 .855T18 13.2Zm-2.4-3.6q.51 0 .855-.345T16.8 8.4q0-.51-.345-.855T15.6 7.2q-.51 0-.855.345T14.4 8.4q0 .51.345 .855T15.6 9.6ZM6.9 13.2h1.8v-2.1h2.1v-1.8h-2.1v-2.1h-1.8v2.1h-2.1v1.8h2.1v2.1Z";
const ICON_ON = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24"><path fill="currentColor" d="${GAME}"/></svg>`;
const ICON_OFF =
  `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">` +
  `<mask id="m"><rect fill="white" x="0" y="0" width="24" height="24"/>` +
  `<path fill="black" d="M23.27 4.73 19.27 .73 -.27 20.27 3.73 24.27Z"/></mask>` +
  `<path fill="currentColor" mask="url(#m)" d="${GAME}"/>` +
  `<path fill="currentColor" d="M22.7 2.7a1 1 0 0 0-1.4-1.4l-20 20a1 1 0 1 0 1.4 1.4Z"/></svg>`;

// --- protobuf wire format, only what this setting needs ---

const B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";

function fromBase64(text: string): Uint8Array {
  const clean = text.replace(/[^A-Za-z0-9+/]/g, "");
  const out: number[] = [];
  let bits = 0;
  let value = 0;
  for (const char of clean) {
    value = (value << 6) | B64.indexOf(char);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out.push((value >> bits) & 0xff);
    }
  }
  return Uint8Array.from(out);
}

function toBase64(bytes: Uint8Array): string {
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    out += B64[(n >> 18) & 63] + B64[(n >> 12) & 63];
    out += i + 1 < bytes.length ? B64[(n >> 6) & 63] : "=";
    out += i + 2 < bytes.length ? B64[n & 63] : "=";
  }
  return out;
}

interface Field {
  number: number;
  wire: number;
  /// The varint's value, or the bytes of a length-delimited field.
  value: number | Uint8Array;
  /// The field's own bytes, tag included.
  raw: Uint8Array;
}

function readVarint(bytes: Uint8Array, at: number): [number, number] {
  let value = 0;
  let scale = 1;
  for (;;) {
    if (at >= bytes.length) throw new Error("truncated varint");
    const byte = bytes[at++];
    value += (byte & 0x7f) * scale;
    if (!(byte & 0x80)) return [value, at];
    scale *= 128;
    if (scale > 2 ** 63) throw new Error("varint too long");
  }
}

function fields(bytes: Uint8Array): Field[] {
  const out: Field[] = [];
  let at = 0;
  while (at < bytes.length) {
    const start = at;
    const [tag, next] = readVarint(bytes, at);
    at = next;
    const number = Math.floor(tag / 8);
    const wire = tag & 7;
    let value: number | Uint8Array;
    if (wire === 0) {
      [value, at] = readVarint(bytes, at);
    } else if (wire === 2) {
      const [len, body] = readVarint(bytes, at);
      if (body + len > bytes.length) throw new Error("truncated field");
      value = bytes.subarray(body, body + len);
      at = body + len;
    } else if (wire === 1 || wire === 5) {
      at += wire === 1 ? 8 : 4;
      if (at > bytes.length) throw new Error("truncated field");
      value = 0;
    } else {
      throw new Error(`unsupported wire type ${wire}`);
    }
    out.push({ number, wire, value, raw: bytes.subarray(start, at) });
  }
  return out;
}

function varint(value: number): number[] {
  const out: number[] = [];
  while (value >= 0x80) {
    out.push((value % 128) | 0x80);
    value = Math.floor(value / 128);
  }
  out.push(value);
  return out;
}

function message(number: number, body: ArrayLike<number>): number[] {
  return [...varint(number * 8 + 2), ...varint(body.length), ...Array.from(body)];
}

const lastOf = (list: Field[], number: number) => list.filter((f) => f.number === number).pop();

/// What the preloaded settings say about sharing the current game, and the data version read.
function readSettings(settings: string): { show: boolean; version: number | null; status: Uint8Array } {
  const top = fields(fromBase64(settings));
  const status = lastOf(top, STATUS)?.value;
  const statusBytes = status instanceof Uint8Array ? status : new Uint8Array();
  const wrapper = lastOf(fields(statusBytes), SHOW_CURRENT_GAME)?.value;
  // An absent BoolValue is the default, true; a present one without `value` is false.
  const show = wrapper instanceof Uint8Array ? lastOf(fields(wrapper), 1)?.value === 1 : true;
  const versions = lastOf(top, VERSIONS)?.value;
  const version =
    versions instanceof Uint8Array ? ((lastOf(fields(versions), DATA_VERSION)?.value as number) ?? null) : null;
  return { show, version, status: statusBytes };
}

/// A PreloadedUserSettings holding only `status`, copied from `status` with `show_current_game`
/// set to `show`.
function statusPatch(status: Uint8Array, show: boolean): string {
  const kept = fields(status).filter((f) => f.number !== SHOW_CURRENT_GAME);
  const body = [...kept.flatMap((f) => Array.from(f.raw)), ...message(SHOW_CURRENT_GAME, [0x08, show ? 1 : 0])];
  return toBase64(Uint8Array.from(message(STATUS, body)));
}

// --- the button ---

interface ProtoReply {
  settings?: string;
  out_of_date?: boolean;
}

let shown: boolean | null = null;
let busy = false;
let reads = 0;

const add = phoenix.ui.addUserPanelButton;
const button = add?.({
  icon: ICON_ON,
  label: "Disable Game Activity",
  onPress() {
    void toggle();
  },
});
if (!button) phoenix.log.warn("this runtime has no user panel buttons");

function draw(show: boolean) {
  shown = show;
  button?.update(
    show
      ? { icon: ICON_ON, label: "Disable Game Activity", tint: null }
      : { icon: ICON_OFF, label: "Enable Game Activity", tint: DANGER },
  );
}

async function current() {
  const res = await phoenix.discord.get(PRELOADED);
  const reply = res.ok ? res.json<ProtoReply>() : null;
  if (!reply?.settings) throw new Error(`settings read failed (${res.status})`);
  return readSettings(reply.settings);
}

async function toggle() {
  if (busy) return;
  busy = true;
  try {
    const now = await current();
    const body: Record<string, unknown> = { settings: statusPatch(now.status, !now.show) };
    if (now.version != null) body.required_data_version = now.version;
    const res = await phoenix.discord.patch(PRELOADED, body);
    const reply = res.ok ? res.json<ProtoReply>() : null;
    if (!reply?.settings) throw new Error(`settings write failed (${res.status})`);
    const after = readSettings(reply.settings);
    draw(after.show);
    if (reply.out_of_date) phoenix.ui.toast("Settings changed elsewhere, press again");
    else phoenix.ui.toast(after.show ? "Sharing your activity" : "Not sharing your activity");
  } catch (err) {
    phoenix.log.error("toggle failed", String(err));
    phoenix.ui.toast("Couldn't change activity sharing");
  } finally {
    busy = false;
  }
}

if (button) {
  // Follow the switch in Activity Privacy and other clients' changes that Phoenix saves.
  phoenix.discord.onResponse({ method: "PATCH", pathPrefix: PRELOADED }, (res) => {
    const settings = res.json<ProtoReply>()?.settings;
    if (!settings) return;
    try {
      const { show } = readSettings(settings);
      if (show !== shown) draw(show);
    } catch {}
  });
  readInitial();
}

/// Reads the setting once Phoenix has a session. `phoenix.discord` rejects until Phoenix's own
/// first API request carried one, which at startup comes after plugins load, so a failed read
/// waits for Phoenix's next request and tries again.
function readInitial() {
  reads += 1;
  current()
    .then(({ show }) => {
      if (shown === null) draw(show);
    })
    .catch((err) => {
      if (reads >= INITIAL_READS) phoenix.log.warn("initial read failed", String(err));
      else afterNextRequest(readInitial);
    });
}

/// Runs `then` after the next API request Phoenix makes, outside the request's hook.
function afterNextRequest(then: () => void) {
  let seen = false;
  const remove = phoenix.discord.onRequest({}, () => {
    if (seen) return;
    seen = true;
    void Promise.resolve().then(() => {
      remove();
      then();
    });
  });
}

expose("game-activity-toggle", {
  readSettings,
  statusPatch,
  fromBase64,
  toBase64,
  state: () => shown,
});
