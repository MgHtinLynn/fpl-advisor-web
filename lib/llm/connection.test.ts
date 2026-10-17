import { get } from "idb-keyval";
import { describe, expect, it, vi } from "vitest";
import { clearAiConnection, getAiConnection, saveAiConnection } from "./connection";

// idb-keyval over a Map, standing in for this browser's IndexedDB.
vi.mock("idb-keyval", () => {
  const db = new Map<string, unknown>();
  return {
    get: async (k: string) => db.get(k),
    set: async (k: string, v: unknown) => void db.set(k, v),
    del: async (k: string) => void db.delete(k),
    entries: async () => [...db],
    clear: async () => db.clear(),
  };
});

describe("AI connection storage", () => {
  it("keeps the connection under 'aiConnection', the key Export JSON leaves out, and reads null once cleared", async () => {
    const c = { provider: "gemini", key: "test-key-not-real", model: "gemini-3.5-flash" } as const;
    expect(await getAiConnection()).toBeNull();
    await saveAiConnection(c);
    expect(await get("aiConnection")).toEqual(c);
    expect(await getAiConnection()).toEqual(c);
    await clearAiConnection();
    expect(await getAiConnection()).toBeNull();
  });
});
