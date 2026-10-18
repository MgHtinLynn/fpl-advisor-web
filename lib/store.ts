"use client";

// Personal data lives only in this browser (IndexedDB via idb-keyval). PLAN §1, ARCHITECTURE rule 1.
import { clear, del, delMany, entries, get, set } from "idb-keyval";
import { managerStateRequestSchema } from "./schemas/manager";

export type StoreKey =
  | "teamId"
  | "pending"
  | "suggestions"
  | "feedback"
  | "goal"
  | "chat"
  | "aiConnection";

/** "team" keys belong to the saved team and are cleared when it changes; the others stay on the device. */
const SCOPE: Record<StoreKey, "team" | "device"> = {
  teamId: "device",
  pending: "team",
  suggestions: "team",
  feedback: "team",
  goal: "device",
  chat: "team",
  aiConnection: "device",
};
const TEAM_KEYS = (Object.keys(SCOPE) as StoreKey[]).filter((k) => SCOPE[k] === "team");

/** The team id if the server accepts it (PLAN §5: 1 to 10 digits), trimmed and without leading zeros, so "0123" is
 *  the same team as "123". null otherwise. */
export function parseTeamId(raw: string) {
  const id = raw.trim();
  return managerStateRequestSchema.shape.teamId.safeParse(id).success ? String(Number(id)) : null;
}

export const store = {
  // async: idb-keyval can throw synchronously when storage is blocked; this makes it a rejection.
  get: async <T>(key: StoreKey) => get<T>(key),
  set: async (key: StoreKey, value: unknown) => set(key, value),
  del: async (key: StoreKey) => del(key),
  /** Saves the team id. Suggestions, decisions, pending moves and chat belong to the saved team, so a different team
   *  starts clean. The new id goes in first, so a dashboard run still in flight for the old team stops writing (its
   *  save()). The delete is one transaction; if it fails, the old id goes back next to the old team's data. */
  async switchTeam(id: string) {
    const prev = await get<string>("teamId");
    await set("teamId", id);
    if (!prev || prev === id) return;
    try {
      await delMany(TEAM_KEYS);
    } catch (e) {
      await set("teamId", prev);
      throw e;
    }
  },
  /** Everything on this device, for "Export as JSON", except the user's AI key (PLAN §2 key safety), the team id
   *  (classmates send their exports in, PLAN §7.5, and a team id leads to the manager's name on FPL) and the chat (free
   *  text a person typed; the evaluation doesn't need it). */
  async exportJson() {
    const kept = (k: IDBValidKey) => k !== "aiConnection" && k !== "teamId" && k !== "chat";
    const all = Object.fromEntries((await entries()).filter(([k]) => kept(k)));
    return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), data: all }, null, 2);
  },
  /** "Delete all". */
  clearAll: async () => clear(),
};
