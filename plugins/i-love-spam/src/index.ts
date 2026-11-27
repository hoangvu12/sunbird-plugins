// @description Shows messages from "likely spammers" instead of hiding them, a port of Vencord's iLoveSpam
// @version 1.0.0
// @author ported from Vencord (botato, Nyako)

import { expose } from "../../../lib/expose";

// Vencord makes the web client's `hasFlag` answer false for the SPAMMER user flag. Phoenix reads
// the flag from user objects in its payloads (it has the "hidden from likely spammer" bar), so
// this clears the bit from every user in message and member payloads before Phoenix sees them.
// Users Phoenix cached before the plugin ran, or got from READY, keep the flag until they arrive
// again in one of these payloads.

const SPAMMER = 1 << 20;

/// Clears the SPAMMER bit from every user-like object under `value`, and says whether any changed.
function unflag(value: unknown, depth = 0): boolean {
  if (depth > 12 || typeof value !== "object" || value === null) return false;
  let changed = false;
  if (Array.isArray(value)) {
    for (const item of value) changed = unflag(item, depth + 1) || changed;
    return changed;
  }
  const node = value as Record<string, unknown>;
  for (const key of ["public_flags", "flags"] as const) {
    const flags = node[key];
    // Only user objects carry `username`; message and member flags mean other things.
    if (typeof flags === "number" && "username" in node && flags & SPAMMER) {
      node[key] = flags & ~SPAMMER;
      changed = true;
    }
  }
  for (const key of Object.keys(node)) {
    const child = node[key];
    if (typeof child === "object" && child !== null) changed = unflag(child, depth + 1) || changed;
  }
  return changed;
}

const { gateway } = phoenix;
const events = [
  gateway.messageCreate,
  gateway.messageUpdate,
  gateway["guildMemberAdd"],
  gateway["guildMemberUpdate"],
  gateway["guildMembersChunk"],
  gateway["guildMemberListUpdate"],
  gateway["threadMembersUpdate"],
  gateway["channelCreate"],
  gateway["relationshipAdd"],
];
for (const sig of events) {
  if (sig) phoenix.hook(sig as Phoenix.Sig<unknown>, { before: (payload) => void unflag(payload) });
}

// Message history, pins, threads and search all answer with message lists.
const rewrite = (res: Phoenix.InterceptedResponse) => {
  if (res.status !== 200 || !res.body.includes("flags")) return;
  const body = res.json();
  return body !== null && unflag(body) ? { body: body as object } : undefined;
};
phoenix.discord.onResponse({ method: "GET", pathPrefix: "/channels/", pathIncludes: "/messages" }, rewrite);
phoenix.discord.onResponse({ method: "GET", pathPrefix: "/guilds/", pathIncludes: "/messages/search" }, rewrite);

expose("i-love-spam", { unflag, SPAMMER });
