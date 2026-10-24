// lib/kg-load against a fake PostgREST (fetch stubbed) serving kg-snapshot.json, one news fact for Hincapie (id 9)
// and his recent appearances. loadKg caches per module, so each test imports a fresh copy.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import snapshot from "./fixtures/kg-snapshot.json";
import { availability, nextFixtures } from "./kg";

const RUN = "2026-10-15T14:00:00Z";
let tables: Record<string, unknown[]>;
let answer: (table: string) => Response | undefined; // a test's own answer for a table, else its rows
const urls: URL[] = [];

function fakeRest(input: string | URL | Request) {
  const url = new URL(input instanceof Request ? input.url : input);
  urls.push(url);
  const table = url.pathname.slice("/rest/v1/".length);
  return answer(table) ?? Response.json(tables[table]);
}
const pgError = (status: number, message: string, code: string, headers?: HeadersInit) =>
  Response.json({ message, code, details: null, hint: null }, { status, headers });
const load = async () => {
  const { loadKg, KgUnavailableError } = await import("./kg-load");
  return { KgUnavailableError, out: await loadKg().catch((err: unknown) => err) };
};

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
  vi.stubGlobal("fetch", vi.fn(fakeRest));
  urls.length = 0;
  answer = () => undefined;
  tables = {
    collector_runs: [{ ran_at: RUN }],
    teams: snapshot.teams,
    players: snapshot.players,
    fixtures: snapshot.fixtures,
    gameweeks: snapshot.gameweeks,
    news_facts: [{ id: 7, player_id: 9, source_text: "Ankle injury - 75% chance of playing", kind: "ankle", expected_return: null, method: "rule" }],
    player_recent_apps: [{ player_id: 9, n_gws: 8, apps: 6, full_apps: 4, minutes: 450, points: 20, starts: 4, def_contrib: 0, xgc: 0 }],
  };
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("loadKg failures", () => {
  it("throws KgUnavailableError without the Supabase URL or key, before any fetch", async () => {
    for (const name of ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY"]) {
      vi.stubEnv(name, "");
      const { KgUnavailableError, out } = await load();
      expect(out).toBeInstanceOf(KgUnavailableError);
      expect(out).toHaveProperty("message", "Supabase URL or publishable key is not set");
      vi.stubEnv(name, "set");
    }
    expect(urls).toHaveLength(0);
  });

  it("throws KgUnavailableError before the collector's first run, after 1 query", async () => {
    tables.collector_runs = [];
    const { KgUnavailableError, out } = await load();
    expect(out).toBeInstanceOf(KgUnavailableError);
    expect(out).toHaveProperty("message", "no collector run yet");
    expect(urls).toHaveLength(1);
  });

  it("passes a collector_runs error on as KgUnavailableError", async () => {
    answer = (t) => (t === "collector_runs" ? pgError(500, "boom", "XX000") : undefined);
    const { KgUnavailableError, out } = await load();
    expect(out).toBeInstanceOf(KgUnavailableError);
    expect(out).toHaveProperty("message", "boom");
  });

  it("does not retry a Supabase 503: each query is one of the state call's 50 subrequests", async () => {
    answer = (t) => (t === "collector_runs" ? pgError(503, "schema cache not loaded", "PGRST002", { "Retry-After": "0" }) : undefined);
    const { KgUnavailableError, out } = await load();
    expect(out).toBeInstanceOf(KgUnavailableError);
    expect(urls).toHaveLength(1);
  });

  it("fails on any table's error (a missing view) and caches nothing, so the next call loads again", async () => {
    const { loadKg, KgUnavailableError } = await import("./kg-load");
    for (const table of ["teams", "players", "fixtures", "gameweeks", "news_facts", "player_recent_apps"]) {
      const missing = `relation "public.${table}" does not exist`;
      answer = (t) => (t === table ? pgError(404, missing, "42P01") : undefined);
      const err = await loadKg().catch((e: unknown) => e);
      expect(err).toBeInstanceOf(KgUnavailableError);
      expect(err).toHaveProperty("message", missing);
    }
    answer = () => undefined;
    await loadKg();
    expect(urls).toHaveLength(49); // 6 × 7 + 7: no failed load left a cache
  });
});

describe("loadKg", () => {
  it("keeps the KG while the latest collector run stays the same, and rebuilds it for a new run", async () => {
    const { loadKg } = await import("./kg-load");
    const first = await loadKg();
    expect(urls).toHaveLength(7);
    const again = await loadKg();
    expect(urls).toHaveLength(8); // collector_runs only
    expect(again.kg).toBe(first.kg);
    tables.collector_runs = [{ ran_at: "2026-10-15T15:00:00Z" }];
    const next = await loadKg();
    expect(urls).toHaveLength(15);
    expect(next.kg).not.toBe(first.kg);
    expect(next.ranAt).toBe("2026-10-15T15:00:00Z");
  });

  it("selects exactly the columns lib/kg reads, from the latest successful run", async () => {
    const { loadKg } = await import("./kg-load");
    await loadKg();
    const params = Object.fromEntries(urls.map((u) => [u.pathname.slice("/rest/v1/".length), Object.fromEntries(u.searchParams)]));
    expect(params).toEqual({
      collector_runs: { select: "ran_at", ok: "eq.true", order: "ran_at.desc", limit: "1" },
      teams: { select: "id,short_name" },
      players: {
        select:
          "id,web_name,first_name,second_name,team_id,position,now_cost,status,news,chance_next,ep_next,cost_change_start,minutes,selected_pct,form,total_points,penalties_order,corners_order,direct_freekicks_order",
      },
      fixtures: { select: "id,gw,home_id,away_id,home_difficulty,away_difficulty,kickoff" },
      gameweeks: { select: "id,deadline,is_next,finished" },
      news_facts: { select: "id,player_id,source_text,kind,expected_return,method", order: "id.desc", limit: "1000" },
      player_recent_apps: { select: "player_id,n_gws,apps,full_apps,minutes,points,starts,def_contrib,xgc" },
    });
  });

  it("builds the KG from the rows: news facts, fixtures and recent appearances carry their fact ids", async () => {
    const { loadKg } = await import("./kg-load");
    const { kg, ranAt } = await loadKg();
    expect(ranAt).toBe(RUN);
    expect(availability(kg, 9)?.newsFact?.fact).toBe("nf:7");
    expect(nextFixtures(kg, 1, 7)[1].fixtures[0].fact).toBe("fx:71"); // Arsenal's GW8 match
    expect(kg.recent.get(9)?.fact).toBe("ra:9");
  });
});
