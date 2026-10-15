import { describe, expect, it } from "vitest";
import type { Row } from "./database.types";
import snapshot from "./fixtures/kg-snapshot.json";
import { availability, buildKg, clubCount, nextFixtures, type KgRows } from "./kg";

// Real export of 15 Oct 2026 (GW1–6 finished, GW7 next): all teams, fixtures and gameweeks, 58 players.
// The real season has no blank or double yet, so those cases are synthetic edits of it.
const real: KgRows = { ...snapshot, newsFacts: [] };
const kg = buildKg(real);
const ARS = 1;
const EVE = 9;

const moveFixture = (id: number, change: Partial<Row<"fixtures">>) =>
  buildKg({ ...real, fixtures: real.fixtures.map((f) => (f.id === id ? { ...f, ...change } : f)) });

describe("nextFixtures", () => {
  it("lists the next five gameweeks with side, opponent and difficulty", () => {
    const slots = nextFixtures(kg, ARS, 7);
    expect(slots.map((s) => s.gw)).toEqual([7, 8, 9, 10, 11]);
    expect(slots.map((s) => s.fixtures.map((f) => `${f.opponentShort} ${f.home ? "H" : "A"} ${f.difficulty}`))).toEqual([
      ["NFO A 3"],
      ["EVE H 3"],
      ["LIV A 4"],
      ["HUL H 2"],
      ["NEW A 3"],
    ]);
    expect(slots[1]).toEqual({
      fact: "gw:8",
      gw: 8,
      blank: false,
      double: false,
      fixtures: [{ fact: "fx:71", fixtureId: 71, opponentId: EVE, opponentShort: "EVE", home: true, difficulty: 3 }],
    });
    expect(slots.some((s) => s.blank || s.double)).toBe(false);
  });

  it("gives the away side its own difficulty", () => {
    expect(nextFixtures(kg, EVE, 8, 1)[0].fixtures[0]).toMatchObject({ fact: "fx:71", opponentShort: "ARS", home: false, difficulty: 5 });
  });

  it("stops after the last gameweek", () => {
    expect(nextFixtures(kg, ARS, 36).map((s) => s.gw)).toEqual([36, 37, 38]);
  });

  it("flags a blank for both teams when a fixture is unscheduled (gw null is ignored)", () => {
    const postponed = moveFixture(71, { gw: null });
    for (const team of [ARS, EVE]) {
      const [gw8] = nextFixtures(postponed, team, 8, 1);
      expect(gw8).toMatchObject({ gw: 8, fixtures: [], blank: true, double: false });
    }
    expect(nextFixtures(postponed, ARS, 9, 1)[0].fixtures.map((f) => f.fact)).toEqual(["fx:87"]);
  });

  it("flags a double, fixtures in kickoff order", () => {
    const rescheduled = moveFixture(71, { gw: 9, kickoff: "2026-11-04T19:30:00+00:00" });
    const [gw8, gw9] = nextFixtures(rescheduled, ARS, 8, 2);
    expect(gw8.blank).toBe(true);
    expect(gw9).toMatchObject({ blank: false, double: true });
    expect(gw9.fixtures.map((f) => f.fact)).toEqual(["fx:87", "fx:71"]);
  });
});

describe("availability", () => {
  it("returns status, chance and news with the player's fact id", () => {
    expect(availability(kg, 9)).toEqual({
      fact: "pl:9",
      status: "d",
      chance: 75,
      news: "Ankle injury - 75% chance of playing",
      newsFact: null,
    });
    expect(availability(kg, 1)).toMatchObject({ status: "a", chance: null, news: "" });
    expect(availability(kg, 999_999)).toBeNull();
  });

  it("attaches the news fact only while its text is the player's current news", () => {
    const fact = (id: number, player_id: number, source_text: string, kind: string): Row<"news_facts"> => ({
      id,
      player_id,
      collected_at: "2026-10-15T09:00:00+00:00",
      source_text,
      kind,
      expected_return: null,
      method: "rule",
      confidence: 0.95,
    });
    const withNews = buildKg({
      ...real,
      newsFacts: [
        fact(7, 9, "Ankle injury - 75% chance of playing", "ankle"),
        fact(3, 9, "Knock - 75% chance of playing", "knock"), // older note, no longer current
        fact(8, 6, "Back injury - Unknown return date", "back"),
        fact(5, 1, "Hamstring injury - 50% chance of playing", "hamstring"), // player 1 has recovered: news ""
        fact(4, 36, "Ankle injury - 75% chance of playing", "ankle"), // text differs from 36's current news
      ],
    });
    expect(availability(withNews, 9)?.newsFact).toMatchObject({ fact: "nf:7", kind: "ankle", method: "rule" });
    expect(availability(withNews, 6)?.newsFact?.fact).toBe("nf:8");
    expect(availability(withNews, 1)).toMatchObject({ status: "a", news: "", newsFact: null });
    expect(availability(withNews, 36)?.newsFact).toBeNull();
  });
});

describe("clubCount", () => {
  it("counts squad players at one club", () => {
    const squad = [1, 6, 9, 32, 36, 356, 411];
    expect(clubCount(kg, squad, ARS)).toBe(3);
    expect(clubCount(kg, squad, 2)).toBe(2);
    expect(clubCount(kg, squad, 20)).toBe(0);
    expect(clubCount(kg, [999_999], ARS)).toBe(0);
  });
});
