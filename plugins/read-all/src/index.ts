// @description Marks every server channel read at once, a port of Vencord's ReadAllNotificationsButton
// @version 1.1.0
// @author ported from Vencord (kemo)

// Phoenix's cache keys channels `<guild>:<channel>` and read states `<channel>`, both zero-padded to
// 20 digits. DMs and group DMs sit under the all-zero guild, and Vencord's button leaves them alone.
const DM_GUILD = "00000000000000000000";
// The official client acks at most 100 channels per bulk request.
const BATCH = 100;

interface Row {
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

async function unread(): Promise<Ack[]> {
  const rows = await phoenix.stores.sql<Row>(
    `SELECT r.k AS c,
            json_extract(r.v, '$.ack_message_id') AS ack,
            json_extract(r.v, '$.last_message_id') AS rs,
            json_extract(ch.v, '$.last_message_id') AS ch
       FROM read_states r JOIN channels ch ON substr(ch.k, 22) = r.k
      WHERE substr(ch.k, 1, 20) <> ?`,
    DM_GUILD,
  );
  const acks: Ack[] = [];
  for (const row of rows) {
    const last = newer(row.rs, row.ch);
    if (!last || (row.ack && BigInt(row.ack) >= BigInt(last))) continue;
    acks.push({ channel_id: unpad(row.c), message_id: last, read_state_type: 0 });
  }
  return acks;
}

let running = false;

async function readAll() {
  if (running) return;
  running = true;
  try {
    const acks = await unread();
    if (acks.length === 0) {
      phoenix.ui.toast("Nothing unread in your servers");
      return;
    }
    const picked = await phoenix.ui.choose({
      title: "Read all",
      message: `Mark ${acks.length} unread server channel${acks.length === 1 ? "" : "s"} as read?`,
      options: ["Mark as read", "Cancel"],
    });
    if (picked !== 0) return;

    let done = 0;
    for (let at = 0; at < acks.length; at += BATCH) {
      const chunk = acks.slice(at, at + BATCH);
      const res = await phoenix.discord.post("/read-states/ack-bulk", { read_states: chunk });
      if (!res.ok) {
        phoenix.log.warn(`ack-bulk returned ${res.status} after ${done} channels`);
        phoenix.ui.toast(`Stopped after ${done} channels: Discord returned ${res.status}`);
        return;
      }
      done += chunk.length;
      // Discord does not echo bulk acks back to the session that sent them, so tell the app
      // directly where the client lets us.
      const ack = phoenix.gateway["messageAck"];
      if (ack) {
        for (const { channel_id, message_id } of chunk) {
          phoenix.enqueue(ack, { channel_id, message_id });
        }
      }
    }
    phoenix.ui.toast(`Marked ${done} channels as read`);
  } catch (error) {
    phoenix.log.error("read all failed", error);
    phoenix.ui.toast("Read all failed, see the plugin log");
  } finally {
    running = false;
  }
}

phoenix.settings.define({
  readAll: {
    type: "button",
    title: "Mark all servers read",
    description: "Acks every unread server channel. DMs are left as they are.",
    onPress: () => void readAll(),
  },
});

// Vencord's placement, under Home. Runtimes without server rail buttons keep the settings button.
const CHECK =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><path fill="currentColor" d="M9 16.2 4.8 12l-1.4 1.4L9 19 21 7l-1.4-1.4L9 16.2Z"/></svg>';
phoenix.ui.addServerRailButton?.({
  id: "read-all",
  icon: CHECK,
  tooltip: "Read all",
  onPress: () => void readAll(),
});

phoenix.ui.addHeaderButton({
  icon: "res://ic_mana_checkmark_large",
  label: "Read all",
  onPress: () => void readAll(),
});
