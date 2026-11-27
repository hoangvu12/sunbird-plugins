// @description Marks every server channel read at once, a port of Vencord's ReadAllNotificationsButton
// @version 1.3.0
// @author ported from Vencord (kemo)

// Phoenix's cache keys channels `<guild>:<channel>` and read states `<channel>`, both zero-padded to
// 20 digits. DMs and group DMs sit under the all-zero guild, and Vencord's button leaves them alone.
const DM_GUILD = "00000000000000000000";
// Vencord acks GuildChannelStore's SELECTABLE and VOCAL channels plus joined threads: text,
// voice, announcement, the three thread types, stage, forum and media.
const TYPES = [0, 2, 5, 10, 11, 12, 13, 15, 16];
// The official client acks at most 100 channels per bulk request.
const BATCH = 100;
// Between chunks of the API fallback, which Discord rate limits after the first.
const PAUSE_MS = 1500;
const TRIES = 4;
const MAX_WAIT_MS = 30_000;

interface Row {
  g: string;
  c: string;
  ack: string | null;
  rs: string | null;
  ch: string | null;
}

interface Ack {
  channel_id: string;
  message_id: string;
  read_state_type: 0;
}

const unpad = (id: string) => id.replace(/^0+/, "") || "0";
const newer = (a: string | null, b: string | null) => {
  if (!a) return b;
  if (!b) return a;
  return BigInt(a) >= BigInt(b) ? a : b;
};

async function unread(): Promise<{ guilds: string[]; acks: Ack[] }> {
  const rows = await phoenix.stores.sql<Row>(
    `SELECT substr(ch.k, 1, 20) AS g,
            r.k AS c,
            json_extract(r.v, '$.ack_message_id') AS ack,
            json_extract(r.v, '$.last_message_id') AS rs,
            json_extract(ch.v, '$.last_message_id') AS ch
       FROM read_states r JOIN channels ch ON substr(ch.k, 22) = r.k
      WHERE substr(ch.k, 1, 20) <> ?
        AND coalesce(json_extract(ch.v, '$.type'), 0) IN (${TYPES.join(", ")})`,
    DM_GUILD,
  );
  const guilds = new Set<string>();
  const acks: Ack[] = [];
  for (const row of rows) {
    const last = newer(row.rs, row.ch);
    if (!last || (row.ack && BigInt(row.ack) >= BigInt(last))) continue;
    guilds.add(unpad(row.g));
    acks.push({ channel_id: unpad(row.c), message_id: last, read_state_type: 0 });
  }
  return { guilds: [...guilds], acks };
}

function retryAfter(res: Phoenix.FetchResponse): number {
  try {
    const seconds = res.json<{ retry_after?: number }>().retry_after;
    if (typeof seconds === "number" && seconds >= 0) {
      return Math.min(Math.ceil(seconds * 1000) + 250, MAX_WAIT_MS);
    }
  } catch {}
  return 5000;
}

// The API path, for when Discord's own Mark As Read isn't reachable. Phoenix doesn't learn about
// these acks until it next syncs read states, so its unread markers may stay until a restart.
async function ackBulk(acks: Ack[]): Promise<void> {
  let done = 0;
  for (let at = 0; at < acks.length; at += BATCH) {
    const chunk = acks.slice(at, at + BATCH);
    if (at > 0) await phoenix.sleep(PAUSE_MS);
    for (let attempt = 1; ; attempt++) {
      const res = await phoenix.discord.post("/read-states/ack-bulk", { read_states: chunk });
      if (res.ok) break;
      if (res.status !== 429 || attempt >= TRIES) {
        throw new Error(`Discord returned ${res.status} after ${done} of ${acks.length} channels`);
      }
      await phoenix.sleep(retryAfter(res));
    }
    done += chunk.length;
  }
}

let running = false;

async function readAll() {
  if (running) return;
  running = true;
  try {
    const { guilds, acks } = await unread();
    if (guilds.length === 0) return;

    // Discord's own Mark As Read picks the channels, paces the acks and updates its read states.
    const states = phoenix.readStates;
    if (states) {
      try {
        await states.markGuildsRead(guilds);
        return;
      } catch (error) {
        phoenix.log.warn("Discord's Mark As Read failed, acking through the API", error);
      }
    }
    await ackBulk(acks);
  } catch (error) {
    phoenix.log.error("read all failed", error);
    phoenix.ui.toast(`Read all failed: ${error instanceof Error ? error.message : error}`);
  } finally {
    running = false;
  }
}

// Vencord's text button above the servers. Runtimes without server rail buttons get a settings
// button instead.
const rail = phoenix.ui.addServerRailButton?.({
  id: "read-all",
  label: "Read All",
  tooltip: "Read All",
  onPress: () => void readAll(),
});

if (!rail) {
  phoenix.settings.define({
    readAll: {
      type: "button",
      title: "Mark all servers read",
      description: "Acks every unread server channel. DMs are left as they are.",
      onPress: () => void readAll(),
    },
  });
}
