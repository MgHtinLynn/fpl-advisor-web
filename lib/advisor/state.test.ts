import { describe, expect, it } from "vitest";
import type { PendingMove } from "../contracts";
import type { FplHistory, FplPicks, FplTransfer } from "../fpl";
import snapshot from "../fixtures/kg-snapshot.json";
import { buildKg } from "../kg";
import { chipsLeft, isChip } from "./chips";
import { adviceGw, buildManagerState, freeTransfers, picksGws, SeasonOverError, sellingPrice, squadPicksOf, statusOf } from "./state";

// Real KG of 15 Oct 2026 (GW1–6 finished, GW7 next); Haaland gets a +£0.6m season rise so the GW1 squad rule shows.
const kg = buildKg({
  ...snapshot,
  newsFacts: [],
  players: snapshot.players.map((p) => (p.id === 411 ? { ...p, cost_change_start: 6 } : p)),
});
const [RAYA, SALIBA, SZOBOSZLAI, HAALAND, TZOLAKIS] = [1, 6, 368, 411, 572];
const [CALAFIORI, PICKFORD, JOAO_PEDRO] = [8, 226, 165];

const pick = (element: number, position: number, element_type: number, flags: Partial<FplPicks["picks"][number]> = {}) => ({
  element,
  position,
  element_type,
  is_captain: false,
  is_vice_captain: false,
  ...flags,
});
const squad = [
  pick(RAYA, 1, 1),
  pick(SALIBA, 2, 2),
  pick(SZOBOSZLAI, 3, 3, { is_vice_captain: true }),
  pick(HAALAND, 4, 4, { is_captain: true }),
  pick(TZOLAKIS, 12, 1),
];
const picksFor = (event: number, bank: number, picks = squad, active_chip: string | null = null): FplPicks => ({
  active_chip,
  entry_history: { event, bank },
  picks,
});
const gwRow = (event: number, event_transfers = 0, extra: Partial<FplHistory["current"][number]> = {}) => ({
  event,
  points: 50,
  overall_rank: 100_000,
  bank: 0,
  event_transfers,
  event_transfers_cost: 0,
  ...extra,
});
const history: FplHistory = {
  current: [gwRow(1), gwRow(2, 1), gwRow(3, 1), gwRow(4, 1, { bank: 5 }), gwRow(5), gwRow(6, 1, { bank: 5 })],
  chips: [{ name: "bboost", event: 2 }],
};
const transfers: FplTransfer[] = [
  { element_in: SALIBA, element_in_cost: 62, element_out: 999, event: 2, time: "2026-08-28T10:00:00Z" },
  { element_in: SZOBOSZLAI, element_in_cost: 65, element_out: 998, event: 4, time: "2026-09-12T10:00:00.123456Z" },
  { element_in: RAYA, element_in_cost: 58, element_out: 997, event: 6, time: "2026-10-09T10:00:00Z" },
  // An older purchase of the same player: the latest one by time wins, whatever the array order.
  { element_in: SZOBOSZLAI, element_in_cost: 70, element_out: 996, event: 3, time: "2026-09-05T10:00:00Z" },
];
const picks = new Map([
  [5, picksFor(5, 5)],
  [6, picksFor(6, 5)],
]);
const build = (pending: PendingMove[] = [], p = picks) => buildManagerState(kg, { history, transfers, picks: p }, pending);
const byId = (state: ReturnType<typeof build>, id: number) => state.squad.find((s) => s.id === id)!;

describe("selling price", () => {
  it("keeps half of a rise, rounded down, and passes a fall on in full", () => {
    expect(sellingPrice(60, 63)).toBe(61);
    expect(sellingPrice(60, 61)).toBe(60);
    expect(sellingPrice(60, 64)).toBe(62);
    expect(sellingPrice(60, 57)).toBe(57);
    expect(sellingPrice(60, 60)).toBe(60);
    expect(sellingPrice(45, 50)).toBe(47);
  });

  it("prices each player from his latest purchase, or the season start for the GW1 squad", () => {
    const s = build();
    expect(byId(s, RAYA)).toMatchObject({ price: 6.1, purchase: 5.8, sell: 5.9 }); // rise of 3 → keeps 1
    expect(byId(s, SALIBA)).toMatchObject({ price: 5.9, purchase: 6.2, sell: 5.9 }); // fall
    expect(byId(s, SZOBOSZLAI)).toMatchObject({ price: 6.9, purchase: 6.5, sell: 6.7 }); // latest buy, not the £7.0m one
    expect(byId(s, HAALAND)).toMatchObject({ price: 15.6, purchase: 15, sell: 15.3 }); // GW1: now − cost_change_start
    expect(byId(s, TZOLAKIS)).toMatchObject({ price: 4.7, purchase: 4.7, sell: 4.7 });
    // A manager who joined later paid that gameweek's price (£15.2m) for players never transferred in.
    const late = buildManagerState(kg, { history, transfers, picks, joinPrices: new Map([[HAALAND, 152]]) }, []);
    expect(byId(late, HAALAND)).toMatchObject({ purchase: 15.2, sell: 15.4 });
    expect(s.squadValue).toBe(38.5);
  });

  it("passes a fall since the season start on in full for the GW1 squad", () => {
    // Tzolakis started the season at £5.0m and is £4.7m now.
    const fell = buildKg({ ...snapshot, newsFacts: [], players: snapshot.players.map((p) => (p.id === TZOLAKIS ? { ...p, cost_change_start: -3 } : p)) });
    expect(byId(buildManagerState(fell, { history, transfers, picks }, []), TZOLAKIS)).toMatchObject({ price: 4.7, purchase: 5, sell: 4.7 });
  });

  it("keeps what was paid for a player the KG doesn't have, and is never 0 (/api/suggest rejects it)", () => {
    // #999999 is gone from the KG: bought in GW6 for £5.5m, or held since GW1 with no price on record.
    const gone = new Map([5, 6].map((gw) => [gw, picksFor(gw, 5, [...squad, pick(999_999, 5, 3)])]));
    const buy: FplTransfer = { element_in: 999_999, element_in_cost: 55, element_out: 995, event: 6, time: "2026-10-09T11:00:00Z" };
    const bought = buildManagerState(kg, { history, transfers: [...transfers, buy], picks: gone }, []);
    expect(byId(bought, 999_999)).toMatchObject({ name: "#999999", club: "?", teamId: 0, price: 5.5, purchase: 5.5, sell: 5.5, epNext: 0, minutes: null, status: "fit" });
    const held = buildManagerState(kg, { history, transfers, picks: gone }, []);
    expect(byId(held, 999_999)).toMatchObject({ price: 4, purchase: 4, sell: 4 }); // FPL's lowest starting price
    // A pending buy whose KG row has no price yet, stored without one.
    const unpriced = buildKg({ ...snapshot, newsFacts: [], players: snapshot.players.map((p) => (p.id === CALAFIORI ? { ...p, now_cost: null } : p)) });
    const s = buildManagerState(unpriced, { history, transfers, picks }, [{ label: "Saliba → Calafiori", outId: SALIBA, inId: CALAFIORI }]);
    expect(byId(s, CALAFIORI)).toMatchObject({ price: 4, purchase: 4, sell: 4 });
    expect(s.bank).toBe(2.4); // 0.5 + 5.9 − 4.0
  });
});

describe("free transfers", () => {
  const hist = (rows: FplHistory["current"], chips: FplHistory["chips"] = []): FplHistory => ({ current: rows, chips });

  it("starts at 1 after GW1, adds 1 a week and caps at 5", () => {
    const rolled = hist([1, 2, 3, 4, 5, 6].map((gw) => gwRow(gw)));
    expect(freeTransfers(rolled, 2)).toBe(1);
    expect(freeTransfers(rolled, 3)).toBe(2);
    expect(freeTransfers(rolled, 6)).toBe(5);
    expect(freeTransfers(rolled, 7)).toBe(5);
  });

  it("drops to 0 (then +1) in a hit week and leaves the bank as it was (no +1) in a Wildcard week", () => {
    expect(freeTransfers(hist([gwRow(1), gwRow(2), gwRow(3, 3, { event_transfers_cost: 4 })]), 4)).toBe(1);
    expect(freeTransfers(hist([gwRow(1), gwRow(2), gwRow(3, 10)], [{ name: "wildcard", event: 3 }]), 4)).toBe(2);
  });

  it("matches a real hit after a Wildcard: FPL charged 4 for 3 transfers in GW5, so GW5 had 2, not 3", () => {
    // FPL manager 77017, 2026/27: WC 3, 1 transfer in GW4 (free), 3 in GW5 (−4).
    const h = hist([gwRow(1), gwRow(2), gwRow(3), gwRow(4, 1), gwRow(5, 3, { event_transfers_cost: 4 })], [
      { name: "wildcard", event: 3 },
    ]);
    expect(freeTransfers(h, 5)).toBe(2);
  });

  it("replays FPL team 1's real GW1–6 (BB 2, WC 3, FH 5, one transfer in GW6)", () => {
    const team1 = hist([gwRow(1), gwRow(2), gwRow(3), gwRow(4), gwRow(5), gwRow(6, 1)], [
      { name: "bboost", event: 2 },
      { name: "wildcard", event: 3 },
      { name: "freehit", event: 5 },
    ]);
    expect(freeTransfers(team1, 7)).toBe(3); // 2 after GW2, kept in WC 3, 3 after GW4, kept in FH 5, 1 used + 1
  });

  it("keeps them in a Free Hit week, uses part of a bank, and ignores the first week's transfers, in any row order", () => {
    const cases: [FplHistory, number, number][] = [
      [hist([gwRow(1), gwRow(2), gwRow(3, 6)], [{ name: "freehit", event: 3 }]), 4, 2],
      [hist([gwRow(1), gwRow(2), gwRow(3), gwRow(4, 2)]), 5, 2], // 3 banked, 2 used
      [hist([gwRow(5, 3), gwRow(6)]), 7, 2], // joined in GW5: his first week leaves 1, whatever he did before its deadline
    ];
    for (const [h, gw, ft] of cases) {
      expect(freeTransfers(h, gw)).toBe(ft);
      expect(freeTransfers({ ...h, current: [...h.current].reverse() }, gw)).toBe(ft);
    }
  });

  it("is 2 for this squad's GW7 (1 a week used, GW5 rolled)", () => {
    expect(build().freeTransfers).toBe(2);
  });
});

describe("chipsLeft", () => {
  const played = [
    { name: "bboost", event: 2 },
    { name: "wildcard", event: 3 },
    { name: "manager", event: 4 }, // unknown chip names are ignored
  ];
  it("counts only chips played in the current half", () => {
    expect(chipsLeft(played, 7)).toEqual(["freehit", "3xc"]);
    expect(chipsLeft(played, 20)).toEqual(["wildcard", "freehit", "bboost", "3xc"]);
    expect(chipsLeft([{ name: "3xc", event: 19 }], 19)).toEqual(["wildcard", "freehit", "bboost"]);
    expect(chipsLeft([{ name: "3xc", event: 19 }], 20)).toContain("3xc");
  });
  it("forbids Free Hit in consecutive gameweeks, across the GW19/20 reset too", () => {
    expect(chipsLeft([{ name: "freehit", event: 19 }], 20)).not.toContain("freehit");
    expect(chipsLeft([{ name: "freehit", event: 19 }], 21)).toContain("freehit");
  });
  it("opens Wildcard and Free Hit from GW2", () => {
    expect(chipsLeft([], 1)).toEqual(["bboost", "3xc"]);
  });
  it("resets at GW20 and closes after GW38", () => {
    expect(chipsLeft([{ name: "wildcard", event: 19 }], 19)).not.toContain("wildcard");
    expect(chipsLeft([{ name: "wildcard", event: 19 }], 20)).toContain("wildcard");
    expect(chipsLeft([{ name: "wildcard", event: 20 }], 21)).not.toContain("wildcard");
    expect(chipsLeft([], 38)).toEqual(["wildcard", "freehit", "bboost", "3xc"]);
    expect(chipsLeft([], 39)).toEqual([]);
  });
  it("knows only FPL's four chip names, not inherited keys", () => {
    expect(["toString", "", null, "3xc"].map(isChip)).toEqual([false, false, false, true]);
  });
});

describe("pending overlay", () => {
  const moves: PendingMove[] = [
    { label: "already live", outId: RAYA, inId: TZOLAKIS }, // in-player already in the squad → skipped
    { label: "wrong position", outId: SALIBA, inId: JOAO_PEDRO }, // DEF out, FWD in → skipped
    { label: "Haaland → João Pedro", outId: HAALAND, inId: JOAO_PEDRO },
    { label: "Saliba → Calafiori", outId: SALIBA, inId: CALAFIORI },
    { label: "Raya → Pickford", outId: RAYA, inId: PICKFORD },
  ];
  const s = build(moves);

  it("swaps players at their current price and marks them pending", () => {
    expect(s.pendingApplied).toBe(3);
    expect(s.squad.map((p) => p.id)).toEqual([PICKFORD, CALAFIORI, SZOBOSZLAI, JOAO_PEDRO, TZOLAKIS]);
    expect(byId(s, JOAO_PEDRO)).toMatchObject({ slot: 4, pos: "FWD", purchase: 7.8, sell: 7.8, pending: true, captain: false });
    expect(byId(s, SZOBOSZLAI).pending).toBe(false);
  });

  it("moves the bank by sell − buy and uses free transfers down to 0", () => {
    // 0.5 + (15.3 − 7.8) + (5.9 − 5.9) + (5.9 − 5.5)
    expect(s.bank).toBe(8.4);
    expect(s.freeTransfers).toBe(0);
    expect(s.squadValue).toBe(30.6);
  });

  it("applies a chip marked as played whatever the move order: Wildcard transfers stay free", () => {
    const wc: PendingMove = { label: "Play Wildcard", gw: 7, chip: "wildcard" };
    for (const order of [[wc, ...moves], [...moves, wc]]) {
      expect(build(order)).toMatchObject({ pendingApplied: 3, freeTransfers: 2, pendingChip: "wildcard" });
      expect(build(order).chipsLeft).not.toContain("wildcard");
    }
  });

  it("applies a chain in any order and keeps the prices a move was made at", () => {
    const CASH = 32;
    const ab: PendingMove = { label: "Saliba → Calafiori", outId: SALIBA, inId: CALAFIORI };
    const bc: PendingMove = { label: "Calafiori → Cash", outId: CALAFIORI, inId: CASH };
    const pick = ({ squad, bank, freeTransfers, pendingApplied }: ReturnType<typeof build>) => ({
      ids: squad.map((p) => p.id),
      bank,
      freeTransfers,
      pendingApplied,
    });
    expect(pick(build([bc, ab]))).toEqual(pick(build([ab, bc])));
    expect(pick(build([bc, ab])).pendingApplied).toBe(2);

    const stamped = { ...ab, inCost: 55, outSell: 47 };
    const risen = buildKg({
      ...snapshot,
      newsFacts: [],
      players: snapshot.players.map((p) => (p.id === CALAFIORI ? { ...p, now_cost: 70 } : p)),
    });
    const later = buildManagerState(risen, { history, transfers, picks }, [stamped]);
    expect(later.bank).toBe(build([stamped]).bank);
    expect(later.bank).toBe(-0.3); // 0.5 − (5.5 − 4.7)
  });

  it("changes nothing when every move is already live", () => {
    const none = build([{ label: "done", outId: 999, inId: HAALAND }]);
    expect(none.pendingApplied).toBe(0);
    expect(none).toMatchObject({ bank: 0.5, freeTransfers: 2, squadValue: 38.5 });
  });

  it("skips a move whose player in the KG doesn't know", () => {
    const s = build([{ label: "Saliba → ?", outId: SALIBA, inId: 999_999 }]);
    expect(s).toMatchObject({ pendingApplied: 0, bank: 0.5, freeTransfers: 2 });
    expect(s.squad.map((p) => p.id)).toContain(SALIBA);
  });

  it("ignores a chip already played this half and takes one chip a gameweek; Free Hit transfers are free too", () => {
    const bb = build([{ label: "Play Bench Boost", gw: 7, chip: "bboost" }]); // played in GW2
    expect(bb.pendingChip).toBeUndefined();
    expect(bb).toMatchObject({ chipsLeft: ["wildcard", "freehit", "3xc"], freeTransfers: 2 });
    const fh = build([{ label: "Play Free Hit", gw: 7, chip: "freehit" }, ...moves]);
    expect(fh).toMatchObject({ pendingApplied: 3, freeTransfers: 2, pendingChip: "freehit", chipsLeft: ["wildcard", "3xc"] });
    const both = build([
      { label: "Play Wildcard", gw: 7, chip: "wildcard" },
      { label: "Play Triple Captain", gw: 7, chip: "3xc" },
    ]);
    expect(both).toMatchObject({ pendingChip: "wildcard", chipsLeft: ["freehit", "3xc"] });
  });
});

describe("squad enrichment", () => {
  const s = build();

  it("maps FPL status and chance to the availability badge", () => {
    expect(statusOf("a", null)).toEqual({ status: "fit" });
    expect(statusOf("d", 75)).toEqual({ status: "75" });
    expect(statusOf("d", 50)).toEqual({ status: "50" });
    expect(statusOf("d", 25)).toEqual({ status: "out" });
    expect(statusOf("d", 0)).toEqual({ status: "out" });
    expect([statusOf("d", null), statusOf("d", 74), statusOf("d", 49), statusOf(null, null)]).toEqual([
      { status: "75" },
      { status: "50" },
      { status: "out" },
      { status: "fit" },
    ]);
    expect(statusOf("i", 0)).toEqual({ status: "out", statusLabel: "Injured" });
    expect(statusOf("s", 0)).toEqual({ status: "out", statusLabel: "Suspended" });
    expect(statusOf("u", 0)).toEqual({ status: "out", statusLabel: "Unavailable" });
    expect(statusOf("n", 0)).toEqual({ status: "out", statusLabel: "Not in squad" });
  });

  it("adds club, position, status, news, roles and the next 5 fixtures from the KG", () => {
    expect(s).toMatchObject({ gw: 7, deadline: "2026-10-17T17:00:00+07:00", gws: [7, 8, 9, 10, 11], chipsLeft: ["wildcard", "freehit", "3xc"] });
    const saliba = byId(s, SALIBA);
    expect(saliba).toMatchObject({ name: "Saliba", club: "ARS", teamId: 1, pos: "DEF", status: "out", statusLabel: "Injured", chance: 0 });
    expect(saliba.news).toBe("Back injury - Unknown return date");
    expect(saliba.fixtures).toHaveLength(5);
    expect(saliba.fixtures[1]).toEqual([{ opp: "EVE", home: true, fdr: 3, factId: "fx:71" }]);
    expect(saliba.factIds).toContain("pl:6");
    expect(saliba.factIds).toContain("fx:71");
    expect(byId(s, SZOBOSZLAI)).toMatchObject({ status: "75", vice: true, bench: false });
    expect(byId(s, HAALAND)).toMatchObject({ captain: true, epNext: 6, chance: null, status: "fit", news: undefined });
    expect(byId(s, TZOLAKIS).bench).toBe(true);
  });

  it("lists finished gameweeks with transfers, hit, captain and chip", () => {
    expect(s.past.map((p) => p.gw)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(s.past[1]).toMatchObject({ chip: "bboost", captainId: null });
    expect(s.past[3]).toMatchObject({
      bank: 0.5,
      transfers: [{ outId: 998, inId: SZOBOSZLAI, inCost: 6.5, out: "#998", in: "Szoboszlai" }],
    });
    expect(s.past[5]).toMatchObject({
      gw: 6,
      points: 50,
      overallRank: 100_000,
      captainId: HAALAND,
      captain: "Haaland",
      chip: null,
      hit: 0,
    });
    expect(s.past[1].captain).toBeNull();
    // A 4-point hit in GW3 (2 transfers, 1 free) and a chip name FPL may add later in GW4.
    const current = history.current.map((h) => (h.event === 3 ? { ...h, event_transfers: 2, event_transfers_cost: 4 } : h));
    const chips = [...history.chips, { name: "manager", event: 4 }];
    const hit = buildManagerState(kg, { history: { current, chips }, transfers, picks }, []);
    expect(hit.past.slice(2, 4)).toMatchObject([{ gw: 3, hit: 4 }, { gw: 4, hit: 0, chip: null }]);
  });

  it("advises on the squad from before a Free Hit week (it reverts)", () => {
    const fh = new Map([
      [5, picksFor(5, 5)],
      [6, picksFor(6, 30, [pick(PICKFORD, 1, 1), pick(CALAFIORI, 2, 2)], "freehit")],
    ]);
    const s = build([], fh);
    expect(s.squad.map((p) => p.id)).toEqual([RAYA, SALIBA, SZOBOSZLAI, HAALAND, TZOLAKIS]);
    expect(s.bank).toBe(0.5);
  });

  it("advises on a Free Hit squad when it is the only week played, and needs the latest week's picks", () => {
    const fhOnly = picksFor(5, 30, [pick(PICKFORD, 1, 1)], "freehit");
    expect(squadPicksOf({ current: [gwRow(5)], chips: [] }, new Map([[5, fhOnly]]))).toBe(fhOnly);
    expect(() => build([], new Map([[5, picksFor(5, 5)]]))).toThrow("no picks for the latest gameweek");
  });

  it("fetches the picks of the last 5 played gameweeks, in order", () => {
    const played = (events: number[]): FplHistory => ({ current: events.map((e) => gwRow(e)), chips: [] });
    expect(picksGws(played([1, 2, 3, 4, 5, 6, 7, 8]))).toEqual([4, 5, 6, 7, 8]);
    expect(picksGws(played([2, 1]))).toEqual([1, 2]);
  });

  it("advises on FPL's next gameweek, else the first unfinished one, and refuses once the season is over", () => {
    const season = (finished: boolean[]) =>
      buildKg({ teams: [], players: [], fixtures: [], newsFacts: [], gameweeks: finished.map((f, i) => ({ id: i + 1, deadline: null, is_next: null, finished: f })) });
    expect(adviceGw(kg)).toBe(7);
    expect(adviceGw(season([true, false]))).toBe(2);
    expect(() => adviceGw(season([true, true]))).toThrow(SeasonOverError);
  });

  it("moves on to the next gameweek once FPL's history has the one the KG still calls next", () => {
    const after = { ...history, current: [...history.current, gwRow(7, 1)] };
    const s = buildManagerState(kg, { history: after, transfers, picks: new Map([...picks, [7, picksFor(7, 5)]]) }, []);
    expect(s).toMatchObject({ gw: 8, gws: [8, 9, 10, 11, 12], freeTransfers: 2 });
  });
});
