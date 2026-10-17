import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseTeamId, store } from "./store";

// idb-keyval over a Map, as one browser profile holds it. A delete of `refuse` fails the way IndexedDB does (quota,
// a locked profile): on its own with del, and for the whole transaction with delMany, which then deletes nothing.
const idb = vi.hoisted(() => {
  const db = new Map<string, unknown>();
  const log: string[] = [];
  const opts = { refuse: "" };
  return {
    db,
    log,
    opts,
    get: vi.fn(async (k: string) => db.get(k)),
    set: async (k: string, v: unknown) => {
      log.push(`set ${k} ${JSON.stringify(v)}`);
      db.set(k, v);
    },
    del: async (k: string) => {
      log.push(`del ${k}`);
      if (k === opts.refuse) throw new Error("refused");
      db.delete(k);
    },
    delMany: async (ks: string[]) => {
      log.push(`delMany ${ks.join(",")}`);
      if (ks.includes(opts.refuse)) throw new Error("refused");
      for (const k of ks) db.delete(k);
    },
    clear: async () => {
      log.push("clear");
      db.clear();
    },
    entries: async () => [...db],
  };
});
vi.mock("idb-keyval", () => idb);

// A browser that holds team 1234567's suggestions, decisions, pending moves and chat, plus the goal and a Gemini key.
const SAVED = {
  teamId: "1234567",
  pending: [{ label: "Saka → Palmer", outId: 1, inId: 2 }],
  suggestions: [{ id: "v1", gw: 8 }],
  feedback: [{ suggestionId: "v1", candidateId: "c:9", decision: "accepted", at: "2026-10-17T09:00:00Z" }],
  chat: [{ who: "user", text: "Why Palmer?" }],
  goal: "rank",
  aiConnection: { provider: "gemini", key: "test-key-not-real", model: "gemini-2.5-flash" },
};

beforeEach(() => {
  idb.db.clear();
  for (const [k, v] of Object.entries(SAVED)) idb.db.set(k, v);
  idb.log.length = 0;
  idb.opts.refuse = "";
});

describe("parseTeamId", () => {
  it("accepts what the server accepts, trimmed and without leading zeros", () => {
    expect(parseTeamId(" 1234567 ")).toBe("1234567");
    expect(parseTeamId("1234567890")).toBe("1234567890");
    expect(parseTeamId("0123")).toBe("123"); // the same FPL team as 123
    expect(parseTeamId("0")).toBe("0"); // the server takes it too; FPL then answers 404
  });

  it("refuses what the server refuses", () => {
    for (const raw of ["", "  ", "12345678901", "12a", "-1", "1.5", "１２３"]) expect(parseTeamId(raw)).toBeNull();
  });
});

describe("store.switchTeam", () => {
  it("saves the new id first, then clears the old team's data in one transaction, keeping the goal and the AI key", async () => {
    await store.switchTeam("7654321");
    // The id goes in first, so a dashboard run still in flight for the old team stops writing (its save()).
    expect(idb.log).toEqual(['set teamId "7654321"', "delMany pending,suggestions,feedback,chat"]);
    expect(Object.fromEntries(idb.db)).toEqual({ teamId: "7654321", goal: "rank", aiConnection: SAVED.aiConnection });
  });

  it("deletes nothing for the same team, a leading zero included, or on the first visit", async () => {
    await store.switchTeam("1234567");
    await store.switchTeam(parseTeamId("01234567")!);
    expect(idb.log).toEqual(['set teamId "1234567"', 'set teamId "1234567"']);
    idb.db.clear();
    await store.switchTeam("7654321");
    expect(idb.log.at(-1)).toBe('set teamId "7654321"');
  });

  it("puts the old id back when the delete fails, so the old team's data is never shown as the new team's", async () => {
    idb.opts.refuse = "feedback";
    await expect(store.switchTeam("7654321")).rejects.toThrow("refused");
    expect(Object.fromEntries(idb.db)).toEqual(SAVED);
    // Trying again still clears, because the saved id is the old one.
    idb.opts.refuse = "";
    await store.switchTeam("7654321");
    expect(Object.fromEntries(idb.db)).toEqual({ teamId: "7654321", goal: "rank", aiConnection: SAVED.aiConnection });
  });
});

describe("store.exportJson", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-18T00:00:00Z"));
  });
  afterEach(() => vi.useRealTimers());

  it("exports everything on this device except the AI key and the team id", async () => {
    const out = await store.exportJson();
    const { pending, suggestions, feedback, chat } = SAVED;
    expect(JSON.parse(out)).toEqual({
      version: 1,
      exportedAt: "2026-10-18T00:00:00.000Z",
      data: { pending, suggestions, feedback, chat, goal: "rank" },
    });
    expect(out).not.toContain("test-key-not-real");
    expect(out).not.toContain("1234567");
    expect(out).toContain('\n  "version": 1'); // indented for reading
  });
});

describe("store", () => {
  it("turns a synchronous IndexedDB throw into a rejection, which callers' .catch relies on", async () => {
    idb.get.mockImplementationOnce(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const read = store.get("teamId"); // a synchronous throw would fail the test here
    await expect(read).rejects.toThrow("blocked");
  });

  it("clears the whole device on Delete all, the AI key included", async () => {
    await store.clearAll();
    expect(idb.log).toEqual(["clear"]);
    expect(idb.db.size).toBe(0);
  });
});
