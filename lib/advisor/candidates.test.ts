import { describe, expect, it } from "vitest";
import { buildKg, type KgPlayer, type KgRows } from "../kg";
import { comeback, context, est, type AdvisorPlayer, type AdvisorState } from "./candidates";
import { suggest } from "./suggest";

// Two clubs that meet every gameweek, deadlines every Saturday from 1 Aug 2026. GW1–4 are finished and were hard for
// club 1 (difficulty 5) and easy for club 2 (2); from GW5, the advice gameweek, both are difficulty 3.
const deadline = (gw: number) => new Date(Date.UTC(2026, 7, 7 * gw - 6, 10)).toISOString(); // GW5 29 Aug, GW6 5 Sep, GW7 12 Sep
const HAMSTRING = "Hamstring injury - Expected back 10 Sep";
const player = (id: number, team_id: number, extra: Partial<KgPlayer>): KgPlayer => ({
  id,
  web_name: `P${id}`,
  first_name: null,
  second_name: null,
  team_id,
  position: 4,
  now_cost: 60,
  status: "a",
  news: "",
  chance_next: null,
  ep_next: 3,
  cost_change_start: null,
  minutes: 400,
  selected_pct: null,
  form: null,
  total_points: null,
  penalties_order: null,
  corners_order: null,
  direct_freekicks_order: null,
  ...extra,
});
const rows = (kind = "hamstring", expected_return = "2026-09-10"): KgRows => ({
  teams: [
    { id: 1, short_name: "AAA" },
    { id: 2, short_name: "BBB" },
  ],
  players: [player(10, 2, { status: "i", chance_next: 0, ep_next: 0, news: HAMSTRING }), player(20, 1, { penalties_order: 1, corners_order: 1 })],
  fixtures: Array.from({ length: 10 }, (_, i) => ({
    id: i + 1,
    gw: i + 1,
    home_id: 1,
    away_id: 2,
    home_difficulty: i < 4 ? 5 : 3,
    away_difficulty: i < 4 ? 2 : 3,
    kickoff: deadline(i + 1),
  })),
  gameweeks: Array.from({ length: 10 }, (_, i) => ({ id: i + 1, deadline: deadline(i + 1), is_next: i === 4, finished: i < 4 })),
  newsFacts: [{ id: 7, player_id: 10, source_text: HAMSTRING, kind, expected_return, method: "rule" }],
  recentApps: [
    { player_id: 10, n_gws: 4, apps: 4, full_apps: 4, minutes: 360, points: 24, starts: 4, def_contrib: 0, xgc: 0 },
    { player_id: 20, n_gws: 4, apps: 3, full_apps: 2, minutes: 200, points: 9, starts: 2, def_contrib: 6, xgc: 0 },
  ],
});
const OUT: AdvisorPlayer = {
  id: 10,
  name: "P10",
  club: "BBB",
  teamId: 2,
  pos: "FWD",
  price: 6,
  sell: 6,
  purchase: 6,
  slot: 1,
  epNext: 0,
  minutes: 400,
  chance: 0,
  status: "out",
  statusLabel: "Injured",
};
const state: AdvisorState = { gw: 5, bank: 0, freeTransfers: 1, chipsLeft: [], squad: [OUT] };
const FDR3 = [[{ opp: "AAA", home: true, fdr: 3 as const }]];

describe("est per slot", () => {
  it("takes FPL's chance back out of a doubtful player's later gameweeks", () => {
    expect(est(2.5, 0.5, [...FDR3, ...FDR3, ...FDR3], 0, 1)).toBeCloseTo(2.5); // ep_next already has the 50%
    expect(est(2.5, 0.5, [...FDR3, ...FDR3, ...FDR3])).toBeCloseTo(2.5 + 5 + 5);
  });

  it("splits a double's ep_next per match, leaves a blank next gameweek at 0 and clips a comeback to the slots", () => {
    const F = FDR3[0][0];
    expect(est(6, 1, [[F, F], [F]])).toBeCloseTo(9); // 3 + 3, then 3
    expect(est(0, 1, [[], [F]])).toBe(0);
    expect(est(0, 0, [[F], [F], [F]], 1, 10, { slot: 2, ep: 4 })).toBe(4); // slot 1 still out, `to` stops at 3 slots
  });

  it("divides difficulty by the club's last 4 finished fixtures, the divisor clamped at 0.8", () => {
    const { slots } = context(buildKg(rows()), state);
    expect(slots.get(1)![0][0].factor).toBeCloseTo(1.25); // after four 5s (mean factor 0.7, not × 1.43)
    expect(slots.get(2)![0][0].factor).toBeCloseTo(1 / 1.1); // after four 2s
    expect(est(4, 1, slots.get(1)!, 0, 1)).toBeCloseTo(5);
  });

  it("counts an out player from the first deadline after his news return date, at his shrunk points per appearance", () => {
    const ctx = context(buildKg(rows()), state);
    const back = comeback(ctx, OUT)!;
    expect(back).toMatchObject({ slot: 2, date: "2026-09-10", fact: "nf:7" }); // GW6's 5 Sep deadline is too early
    expect(back.ep).toBeCloseTo((360 * 6 + 270 * 3) / (360 + 270)); // 6 a match shrunk toward the FWD prior 3 (P20)
    const slots = ctx.slots.get(2)!;
    expect(est(0, 0, slots, 0, 3, back)).toBeCloseTo(back.ep * slots[2][0].factor);
    // Never slot 0 (FPL's 0% is for it); no appearances to count, a loan's January date or no date: out for the horizon.
    expect(comeback(context(buildKg(rows("hamstring", "2026-08-20")), state), OUT)?.slot).toBe(1);
    expect(comeback(context(buildKg({ ...rows(), recentApps: [] }), state), OUT)).toBeUndefined();
    expect(comeback(context(buildKg(rows("loan", "2027-01-01")), state), OUT)).toBeUndefined();
    expect(comeback(context(buildKg(rows("hamstring", null as unknown as string)), state), OUT)).toBeUndefined();
  });

  it("has no comeback for a player who can play, stale news or no points per appearance", () => {
    const ctx = context(buildKg(rows()), state);
    expect(comeback(ctx, { ...OUT, status: "fit", chance: null })).toBeUndefined();
    expect(comeback(ctx, { ...OUT, chance: 25 })).toBeUndefined(); // FPL's 'd' at 25%: the badge says out, his chance counts
    const stale = rows();
    stale.players[0] = { ...stale.players[0], news: "" }; // P10's note was cleared after the fact was extracted
    expect(comeback(context(buildKg(stale), state), OUT)).toBeUndefined();
    const negative = { ...rows(), recentApps: [{ player_id: 10, n_gws: 4, apps: 4, full_apps: 4, minutes: 360, points: -2, starts: 4, def_contrib: 0, xgc: 0 }] };
    expect(comeback(context(buildKg(negative), state), OUT)).toBeUndefined();
  });

  it("shows the return date and recent games on the transfer card, citing facts the LLM may quote", () => {
    const r = suggest(buildKg(rows()), { ...state, bank: 1 }, "2026-08-28T00:00:00.000Z");
    const card = r.cards.transfers.find((c) => c.id === "t:10>20")!;
    const line = (src: string) => card.evidence.find((e) => e.src === src);
    expect(line("Return")).toMatchObject({
      text: "Expected back 10 Sep (news) — misses GW5–6, counts from GW7 at about 4.7 a match.",
      factId: "nf:7",
    });
    expect(line("Games")).toMatchObject({
      text: "P20 played 3 of the last 4 gameweeks (2 starts), 9 points; 2.7 defensive contributions per 90.",
      factId: "ra:20",
    });
    expect(line("Set pieces")).toMatchObject({ text: "P20 is first choice for penalties and corners.", factId: "sp:20" });
    expect(line("Games (sold)")?.factId).toBe("ra:10");
    expect(r.facts.map((f) => f.id)).toEqual(expect.arrayContaining(["nf:7", "ra:10", "ra:20", "sp:20"]));
  });
});
