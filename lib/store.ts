"use client";

// Personal data lives only in this browser (IndexedDB via idb-keyval). PLAN §1, ARCHITECTURE rule 1.
import { clear, del, entries, get, set } from "idb-keyval";

export type StoreKey =
  | "teamId"
  | "pending"
  | "suggestions"
  | "feedback"
  | "goal"
  | "chat"
  | "aiConnection";

export const store = {
  // async: idb-keyval can throw synchronously when storage is blocked; this makes it a rejection.
  get: async <T>(key: StoreKey) => get<T>(key),
  set: async (key: StoreKey, value: unknown) => set(key, value),
  del: async (key: StoreKey) => del(key),
  /** Everything on this device, for "Export as JSON", except the user's AI key (PLAN §2 key safety) and the team id
   *  (classmates send their exports in, PLAN §7.5, and a team id leads to the manager's name on FPL). */
  async exportJson() {
    const all = Object.fromEntries((await entries()).filter(([k]) => k !== "aiConnection" && k !== "teamId"));
    return JSON.stringify({ version: 1, exportedAt: new Date().toISOString(), data: all }, null, 2);
  },
  /** "Delete all". */
  clearAll: async () => clear(),
};
