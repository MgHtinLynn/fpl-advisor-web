// Subrequests of one state call at GW38 (Workers Free allows 50), worst case: a manager who joined in GW2 and
// never made a transfer (15 element-summary calls), on a cold KG cache (7 Supabase queries). fetch is stubbed.
import { beforeAll, describe, expect, it, vi } from "vitest";
import type { ManagerState } from "@/lib/contracts";
import snapshot from "@/lib/fixtures/kg-snapshot.json";
import { POST } from "./route";

vi.mock("server-only", () => ({}));

const TEAM_ID = "7654321";
const PLAYED = Array.from({ length: 36 }, (_, i) => i + 2); // GW2–37
const picks = snapshot.players.slice(0, 15).map((p, i) => ({
  element: p.id,
  position: i + 1,
  element_type: p.position,
  is_captain: i === 0,
  is_vice_captain: i === 1,
}));
const tables: Record<string, unknown[]> = {
  collector_runs: [{ ran_at: "2027-05-20T00:00:00Z" }],
  teams: snapshot.teams,
  players: snapshot.players,
  fixtures: snapshot.fixtures,
  gameweeks: snapshot.gameweeks.map((g) => ({ ...g, finished: g.id < 38, is_next: g.id === 38 })),
  news_facts: [],
  player_recent_apps: [],
};

const urls: string[] = [];
let fplStatus = 200;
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
  if (url.pathname.startsWith("/rest/v1/")) return reply(tables[url.pathname.slice("/rest/v1/".length)]);
  if (fplStatus !== 200) return new Response("<html>blocked</html>", { status: fplStatus });
  if (url.pathname.endsWith("/history/")) {
    const current = PLAYED.map((event) => ({
      event,
      points: 50,
      overall_rank: 1000,
      bank: 0,
      event_transfers: 0,
      event_transfers_cost: 0,
    }));
    return reply({ current, chips: [] });
  }
  if (url.pathname.endsWith("/transfers/")) return reply([]);
  const gw = url.pathname.match(/event\/(\d+)\/picks/)?.[1];
  if (gw) return reply({ active_chip: null, entry_history: { event: Number(gw), bank: 0 }, picks });
  if (url.pathname.includes("element-summary")) return slow(reply({ history: [{ round: 2, value: 50 }] }));
  throw new Error(`unexpected fetch ${url.pathname}`);
}

const post = () =>
  POST(new Request("http://localhost/api/manager/state", { method: "POST", body: JSON.stringify({ teamId: TEAM_ID, pending: [] }) }));

let state: ManagerState;
beforeAll(async () => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = "https://db.example.supabase.co";
  process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
  vi.stubGlobal("fetch", vi.fn(fakeFetch));
  const res = await post();
  expect(res.status).toBe(200);
  state = await res.json();
});

describe("manager/state at GW38", () => {
  it("makes 29 subrequests: 22 FPL (5 picks) + 7 Supabase", () => {
    const fpl = urls.filter((u) => u.startsWith("https://fantasy.premierleague.com/"));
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

  it("logs FPL's status on fpl_busy, never the team ID", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    fplStatus = 403;
    const res = await post();
    expect(res.status).toBe(503);
    expect(warn).toHaveBeenCalledWith("manager/state fpl_busy:", "FPL answered 403");
    expect(JSON.stringify(warn.mock.calls)).not.toContain(TEAM_ID);
  });
});
