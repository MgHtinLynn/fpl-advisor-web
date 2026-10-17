// Subrequests of one state call at GW38 (Workers Free allows 50), worst case: a manager who joined in GW2 and
// never made a transfer (15 element-summary calls), on a cold KG cache (7 Supabase queries). fetch is stubbed.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ManagerState } from "@/lib/contracts";
import snapshot from "@/lib/fixtures/kg-snapshot.json";
import { suggestRequestSchema } from "@/lib/schemas/suggest";
import { POST as suggest } from "../../suggest/route";
import { POST } from "./route";

const TEAM_ID = "7654321";
const FPL = "fantasy.premierleague.com";
const PLAYED = Array.from({ length: 36 }, (_, i) => i + 2); // GW2–37
const squadOf = (players: typeof snapshot.players) =>
  players.map((p, i) => ({
    element: p.id,
    position: i + 1,
    element_type: p.position,
    is_captain: i === 0,
    is_vice_captain: i === 1,
  }));
const picks = squadOf(snapshot.players.slice(0, 15));
const historyOf = (played: number[]) => ({
  current: played.map((event) => ({ event, points: 50, overall_rank: 1000, bank: 0, event_transfers: 0, event_transfers_cost: 0 })),
  chips: [],
});
const tables: Record<string, unknown[]> = {
  collector_runs: [{ ran_at: "2027-05-20T00:00:00Z" }],
  teams: snapshot.teams,
  players: snapshot.players,
  fixtures: snapshot.fixtures,
  gameweeks: snapshot.gameweeks.map((g) => ({ ...g, finished: g.id < 38, is_next: g.id === 38 })),
  news_facts: [],
  player_recent_apps: [],
};
let run = 0;
/** A new collector run, so the next call loads the KG cold (7 Supabase queries). */
const coldKg = () => (tables.collector_runs = [{ ran_at: `2027-05-20T0${++run}:00:00Z` }]);

const urls: string[] = [];
// A test's own answer for a URL (FPL or Supabase); undefined falls through to the defaults below.
let answer: (url: URL) => Response | undefined = () => undefined;
let inFlight = 0;
let maxInFlight = 0; // element-summary calls open at once
const slow = async (res: Response) => {
  maxInFlight = Math.max(maxInFlight, ++inFlight);
  await new Promise((r) => setTimeout(r, 5));
  inFlight--;
  return res;
};
const reply = (body: unknown, status = 200) => Response.json(body, { status });

function fakeFetch(input: string | URL | Request) {
  const url = new URL(input instanceof Request ? input.url : input);
  urls.push(url.href);
  const own = answer(url);
  if (own) return own;
  if (url.pathname.startsWith("/rest/v1/")) return reply(tables[url.pathname.slice("/rest/v1/".length)]);
  if (url.pathname.endsWith("/history/")) return reply(historyOf(PLAYED));
  if (url.pathname.endsWith("/transfers/")) return reply([]);
  const gw = url.pathname.match(/event\/(\d+)\/picks/)?.[1];
  if (gw) return reply({ active_chip: null, entry_history: { event: Number(gw), bank: 0 }, picks });
  if (url.pathname.includes("element-summary")) return slow(reply({ history: [{ round: 2, value: 50 }] }));
  throw new Error(`unexpected fetch ${url.pathname}`);
}
const fplUrls = () => urls.filter((u) => new URL(u).host === FPL);
const summaryIds = () => fplUrls().flatMap((u) => u.match(/element-summary\/(\d+)\//)?.[1] ?? []).map(Number);

const request = (body: string | undefined) => new Request("http://localhost/api/manager/state", { method: "POST", body });
const post = (pending: unknown[] = []) => POST(request(JSON.stringify({ teamId: TEAM_ID, pending })));
const postState = async (pending: unknown[] = []) => {
  const res = await post(pending);
  expect(res.status).toBe(200);
  return (await res.json()) as ManagerState;
};

let first: Response;
let text: string;
let state: ManagerState;
beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  first = await post();
  expect(first.status).toBe(200);
  text = await first.text();
  state = JSON.parse(text);
});
afterEach(() => {
  answer = () => undefined;
  vi.restoreAllMocks();
  vi.useRealTimers(); // a failed postSkippingWaits never reaches its own
});
afterAll(() => {
  vi.unstubAllGlobals();
});

describe("manager/state at GW38", () => {
  it("makes 29 subrequests: 22 FPL (5 picks) + 7 Supabase", () => {
    const fpl = fplUrls();
    expect(fpl.filter((u) => u.includes("/picks/"))).toHaveLength(5);
    expect(fpl.filter((u) => u.includes("element-summary"))).toHaveLength(15);
    expect(maxInFlight).toBeLessThanOrEqual(5); // Workers allow 6 open connections
    expect(fpl).toHaveLength(22);
    expect(urls).toHaveLength(29);
    expect(state.past).toHaveLength(36);
    expect(state.past.filter((p) => p.captainId != null).map((p) => p.gw)).toEqual([33, 34, 35, 36, 37]);
  });

  it("selects named columns and reads news_facts newest first, capped at PostgREST's 1,000 rows", () => {
    const db = urls.filter((u) => u.includes("/rest/v1/")).map((u) => new URL(u));
    expect(db).toHaveLength(7);
    for (const u of db) expect(u.searchParams.get("select")).not.toContain("*");
    const news = db.find((u) => u.pathname.endsWith("/news_facts"))!;
    expect(news.searchParams.get("order")).toBe("id.desc");
    expect(news.searchParams.get("limit")).toBe("1000");
  });

  it("answers the ManagerState contract, uncached, with no team ID in the body or the Supabase URLs", () => {
    expect(first.headers.get("Cache-Control")).toBe("no-store");
    expect(Object.keys(state).sort()).toEqual([
      "bank",
      "chipsLeft",
      "deadline",
      "freeTransfers",
      "gw",
      "gws",
      "past",
      "pendingApplied",
      "squad",
      "squadValue",
    ]); // no pendingChip: none was posted
    expect(state.gw).toBe(38);
    expect(state.gws).toEqual([38]);
    expect(state.squad).toHaveLength(15);
    for (const p of state.squad) {
      expect(p.fixtures).toHaveLength(1); // one slot per gws entry
      for (const f of p.fixtures.flat()) expect([1, 2, 3, 4, 5]).toContain(f.fdr);
    }
    expect(text).not.toContain(TEAM_ID);
    expect(urls.filter((u) => u.includes("/rest/v1/") && u.includes(TEAM_ID))).toEqual([]);
  });

  it("answers a body /api/suggest accepts and ranks", async () => {
    const body = { state, feedback: [], trigger: "initial" };
    expect(suggestRequestSchema.safeParse(body).success).toBe(true);
    const ranked = await suggest(new Request("http://localhost/api/suggest", { method: "POST", body: JSON.stringify(body) }));
    expect(ranked.status).toBe(200);
    expect(await ranked.json()).toMatchObject({ gw: 38, createdAt: "2027-05-20T00:00:00Z" });
  });

  it("logs FPL's status on fpl_busy, never the team ID", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    answer = (u) => (u.host === FPL ? new Response("<html>blocked</html>", { status: 403 }) : undefined);
    const res = await post();
    expect(res.status).toBe(503);
    expect(warn).toHaveBeenCalledWith("manager/state fpl_busy:", "FPL answered 403");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TEAM_ID);
  });
});

describe("manager/state", () => {
  beforeEach(() => {
    urls.length = 0;
  });
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("answers 400 to a malformed body without a subrequest, and never echoes the team ID", async () => {
    const move = { label: "Cash → Hall", outId: 32, inId: 449 };
    const bodies = [
      "not json",
      undefined,
      "{}",
      ...["abc", "", "12345678901", 7654321, "12 34", "7654321x"].map((teamId) => JSON.stringify({ teamId, pending: [] })),
      JSON.stringify({ teamId: TEAM_ID }),
      JSON.stringify({ teamId: TEAM_ID, pending: Array.from({ length: 41 }, () => ({ label: "x" })) }),
      JSON.stringify({ teamId: TEAM_ID, pending: [{ ...move, inCost: 5.3 }] }), // £m, not tenths
      JSON.stringify({ teamId: TEAM_ID, pending: [{ ...move, gw: 39 }] }),
    ];
    for (const body of bodies) {
      const res = await POST(request(body));
      expect(res.status).toBe(400);
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      const text = await res.text();
      expect(JSON.parse(text)).toEqual({ error: "Bad request: expected { teamId, pending }", code: "bad_request" });
      expect(text).not.toContain(TEAM_ID);
    }
    expect(urls).toEqual([]);
  });

  it("answers 404 not_found for a team FPL doesn't know, before any picks call", async () => {
    answer = (u) => (u.pathname.endsWith("/history/") ? new Response("", { status: 404 }) : undefined);
    const res = await post();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Team not found — check your team ID", code: "not_found" });
    expect(urls.filter((u) => u.includes("/picks/"))).toEqual([]);
  });

  it("answers 404 no_picks for a team that hasn't played a gameweek yet", async () => {
    answer = (u) => (u.pathname.endsWith("/history/") ? reply({ current: [], chips: [] }) : undefined);
    const res = await post();
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "This team has no picks yet — come back after its first deadline", code: "no_picks" });
    expect(urls.filter((u) => u.includes("/picks/") || u.includes("element-summary"))).toEqual([]);
  });

  it("answers 503 kg_unavailable without the Supabase env, before the first collector run, or on a table error", async () => {
    const unavailable = { error: "Game data not available yet", code: "kg_unavailable" };
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    let out = await post();
    expect([out.status, await out.json()]).toEqual([503, unavailable]);
    vi.unstubAllEnvs();

    answer = (u) => (u.pathname === "/rest/v1/collector_runs" ? reply([]) : undefined);
    out = await post();
    expect([out.status, await out.json()]).toEqual([503, unavailable]);

    coldKg();
    answer = (u) => (u.pathname === "/rest/v1/players" ? reply({ message: "boom" }, 400) : undefined);
    out = await post();
    expect([out.status, await out.json()]).toEqual([503, unavailable]);
  });

  it("refuses the off-season with 503 season_over, which is no server error to log", async () => {
    coldKg();
    const over = snapshot.gameweeks.map((g) => ({ ...g, finished: true, is_next: false })); // after GW38
    answer = (u) => (u.pathname === "/rest/v1/gameweeks" ? reply(over) : undefined);
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const res = await post();
    coldKg(); // the next call reloads the season's KG
    expect([res.status, await res.json()]).toEqual([
      503,
      { error: "The season is over — advice is back before next season's first deadline", code: "season_over" },
    ]);
    expect(error).not.toHaveBeenCalled();
  });

  it("answers 500 to an unexpected FPL shape and logs only the error, never the team ID", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const history = historyOf(PLAYED);
    answer = (u) =>
      u.pathname.endsWith("/history/") ? reply({ ...history, current: [{ ...history.current[0], points: "50" }] }) : undefined;
    const res = await post();
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "Something went wrong", code: "internal" });
    expect(error).toHaveBeenCalledWith("manager/state failed:", expect.stringMatching(/^ZodError: /));
    expect(JSON.stringify(error.mock.calls)).not.toContain(TEAM_ID);
  });

  it("asks a GW1 manager for no joining prices: his first squad cost the season-start price", async () => {
    answer = (u) => (u.pathname.endsWith("/history/") ? reply(historyOf([1, ...PLAYED])) : undefined); // GW1–37
    const st = await postState();
    expect(fplUrls()).toHaveLength(7); // history, transfers, 5 picks
    expect(st.squad.find((p) => p.id === 1)?.purchase).toBe(6.1); // Raya: now_cost 61, no cost_change_start
  });

  it("prices only the players a late joiner still has from his first squad", async () => {
    const bought = snapshot.players.slice(0, 10).map((p) => ({
      element_in: p.id,
      element_in_cost: p.now_cost,
      element_out: 999,
      event: 3,
      time: "2026-08-20T10:00:00Z",
    }));
    answer = (u) => (u.pathname.endsWith("/transfers/") ? reply(bought) : undefined);
    await postState();
    expect(summaryIds().sort((a, b) => a - b)).toEqual([32, 36, 40, 48, 51]);
  });

  it("falls back to the season-start price when FPL has no joining price, or no summary, for a player", async () => {
    for (const summary of [reply({ history: [{ round: 1, value: 50 }] }), new Response("", { status: 404 })]) {
      answer = (u) => (u.pathname.endsWith("/element-summary/1/") ? summary : undefined);
      const st = await postState();
      expect(st.squad.find((p) => p.id === 1)?.purchase).toBe(6.1); // Raya: now_cost 61 − no change
      expect(st.squad.find((p) => p.id === 6)?.purchase).toBe(5); // Saliba: the GW2 price
    }
  });

  it("answers 503 fpl_busy, not not_found, when FPL has no picks for a week history/ listed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    answer = (u) => (u.pathname.endsWith("/event/35/picks/") ? new Response("", { status: 404 }) : undefined);
    const res = await post();
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: "FPL is busy, try again", code: "fpl_busy" });
  });

  it("prices the squad from before a Free Hit week, which is the one that reverts", async () => {
    const freeHit = { active_chip: "freehit", entry_history: { event: 37, bank: 0 }, picks: squadOf(snapshot.players.slice(15, 30)) };
    answer = (u) => (u.pathname.endsWith("/event/37/picks/") ? reply(freeHit) : undefined);
    await postState();
    expect(summaryIds().sort((a, b) => a - b)).toEqual([1, 6, 8, 9, 18, 19, 22, 23, 24, 27, 32, 36, 40, 48, 51]);
  });

  it("costs 1 Supabase query once the KG is cached", async () => {
    await postState();
    urls.length = 0;
    await postState();
    expect(urls.filter((u) => u.includes("/rest/v1/"))).toEqual([expect.stringContaining("/rest/v1/collector_runs")]);
    expect(fplUrls()).toHaveLength(22);
  });

  it("applies the posted pending moves on top of the last deadline's squad", async () => {
    const st = await postState([{ label: "Cash → Hall", outId: 32, inId: 449, gw: 38, inCost: 53, outSell: 44 }]);
    expect(st.pendingApplied).toBe(1);
    expect(st.bank).toBe(-0.9); // 0 − (5.3 − 4.4)
    expect(st.squad.find((p) => p.id === 449)).toMatchObject({ name: "Hall", pending: true });
    expect(st.squad.some((p) => p.id === 32)).toBe(false);
  });
});

describe("manager/state when FPL fails first tries", () => {
  // Every FPL URL answers 503 on its first try (except one ending in `spared`), then as usual; cold KG.
  const failFirstTries = (spared = "-") => {
    const tried = new Set<string>();
    answer = (u) => {
      if (u.host !== FPL || u.pathname.endsWith(spared) || tried.has(u.href)) return undefined;
      tried.add(u.href);
      return new Response("", { status: 503 });
    };
  };
  // Runs a state call with fake timers, skipping each 500 ms retry wait, then the retries still pending.
  async function postSkippingWaits() {
    vi.useFakeTimers({ toFake: ["setTimeout"] });
    let done = false;
    const res = post().finally(() => (done = true));
    while (!done) await vi.advanceTimersByTimeAsync(500);
    await vi.runAllTimersAsync();
    vi.useRealTimers();
    return res;
  }
  beforeEach(() => {
    urls.length = 0;
    coldKg();
  });

  it("retries 21 FPL calls within Workers Free's 50 subrequests and answers 200", async () => {
    failFirstTries("/transfers/");
    const res = await postSkippingWaits();
    expect(res.status).toBe(200);
    expect(urls).toHaveLength(50); // 7 Supabase + 22 FPL + 21 retries
  });

  it("stops at 50 subrequests when all 22 FPL calls fail once, answering 503 fpl_busy", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    failFirstTries();
    const res = await postSkippingWaits();
    expect(urls).toHaveLength(50); // the 22nd failed call gets no retry
    expect(res.status).toBe(503);
    expect(warn).toHaveBeenCalledWith("manager/state fpl_busy:", "FPL answered 503");
  });
});
