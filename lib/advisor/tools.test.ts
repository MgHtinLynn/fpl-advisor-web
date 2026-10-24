import { describe, expect, it } from "vitest";
import { buildKg, type KgPlayer } from "../kg";
import { findPlayers, runTool } from "./tools";

const player = (id: number, web: string, first: string, second: string, team: number, owned: number): KgPlayer => ({
  id,
  web_name: web,
  first_name: first,
  second_name: second,
  team_id: team,
  position: 3,
  now_cost: 80,
  status: "a",
  news: "",
  chance_next: null,
  ep_next: 5,
  cost_change_start: 0,
  minutes: 500,
  selected_pct: owned,
  form: null,
  total_points: null,
  penalties_order: null,
  corners_order: null,
  direct_freekicks_order: null,
});

const kg = buildKg({
  teams: [
    { id: 1, short_name: "ARS" },
    { id: 2, short_name: "MUN" },
    { id: 3, short_name: "NEW" },
  ],
  players: [
    player(1, "Ødegaard", "Martin", "Ødegaard", 1, 20),
    player(2, "B.Fernandes", "Bruno Miguel", "Borges Fernandes", 2, 35),
    player(3, "Bruno G.", "Bruno", "Guimarães Rodriguez Moura", 3, 12),
    player(4, "Johnson", "Brennan", "Johnson", 2, 4),
    player(5, "Son", "Heung-Min", "Son", 3, 9),
  ],
  fixtures: [{ id: 70, gw: 8, home_id: 1, away_id: 2, home_difficulty: 3, away_difficulty: 4, kickoff: "2026-10-24T14:00:00Z" }],
  gameweeks: [{ id: 8, deadline: "2026-10-23T17:30:00Z", is_next: true, finished: false }],
  newsFacts: [],
});

const sparse: KgPlayer = {
  ...player(6, "", "", "", 0, 0),
  web_name: null,
  first_name: null,
  second_name: null,
  team_id: null,
  position: null,
  status: null,
  ep_next: null,
  now_cost: null,
  selected_pct: null,
  chance_next: 75,
};
const rich = buildKg({
  teams: [
    { id: 1, short_name: "ARS" },
    { id: 2, short_name: "MUN" },
  ],
  players: [
    {
      ...player(7, "O'Reilly", "Nico", "O'Reilly", 2, 3),
      status: "i",
      chance_next: 0,
      news: "Knee injury - Expected back 31 Oct",
      total_points: 31,
      form: 4.2,
      penalties_order: 1,
    },
    player(8, "Mac Allister", "Alexis", "Mac Allister", 1, 15),
    player(9, "Kadıoğlu", "Ferdi", "Kadıoğlu", 1, 2),
    player(10, "Twin", "A", "Twin", 1, 1),
    player(11, "Twin", "B", "Twin", 2, 1),
    sparse,
  ],
  fixtures: [{ id: 71, gw: 8, home_id: 1, away_id: 2, home_difficulty: 2, away_difficulty: null, kickoff: "2026-10-24T14:00:00Z" }],
  gameweeks: [{ id: 8, deadline: "2026-10-23T17:30:00Z", is_next: true, finished: false }],
  newsFacts: [
    { id: 5, player_id: 7, source_text: "Knee injury - Expected back 31 Oct", kind: "knee", expected_return: "2026-10-31", method: "rule" },
  ],
  recentApps: [{ player_id: 7, n_gws: 6, apps: 5, full_apps: 4, minutes: 410, points: 22, starts: 4, def_contrib: 41, xgc: 0 }],
});

describe("findPlayers", () => {
  it("matches accent-free, whole-word prefixes, most-owned first, and an exact name outright", () => {
    expect(findPlayers(kg, "odegaard").map((p) => p.id)).toEqual([1]);
    expect(findPlayers(kg, "bruno").map((p) => p.id)).toEqual([2, 3]);
    expect(findPlayers(kg, "son").map((p) => p.id)).toEqual([5]); // not Johnson
    expect(findPlayers(kg, "bruno fernandes").map((p) => p.id)).toEqual([2]);
    expect(findPlayers(kg, "  ")).toEqual([]);
  });

  it("finds names typed without their apostrophe, space or Turkish dotless i, and lists same-name players", () => {
    expect(findPlayers(rich, "oreilly").map((p) => p.id)).toEqual([7]);
    expect(findPlayers(rich, "reilly").map((p) => p.id)).toEqual([7]);
    expect(findPlayers(rich, "macallister").map((p) => p.id)).toEqual([8]);
    expect(findPlayers(rich, "kadioglu").map((p) => p.id)).toEqual([9]);
    expect(findPlayers(rich, "twin").map((p) => p.id)).toEqual([10, 11]); // two exact names: both offered
  });
});

describe("runTool get_player", () => {
  it("returns one player's facts with ids, choices for several, and says so for none", () => {
    const one = runTool(kg, { name: "get_player", args: { name: "Ødegaard" } });
    expect(one.player).toEqual({ id: 1, name: "Ødegaard", club: "ARS", pos: "MID" });
    expect(one.facts.map((f) => f.id)).toEqual(["pl:1", "ow:1", "fx:70"]);
    expect(one.facts[2].text).toBe("GW8: home to MUN, difficulty 3.");

    const two = runTool(kg, { name: "get_player", args: { name: "Bruno" } });
    expect(two.choices).toEqual([
      { id: 2, name: "Bruno Miguel Borges Fernandes", club: "MUN", pos: "MID" },
      { id: 3, name: "Bruno Guimarães Rodriguez Moura", club: "NEW", pos: "MID" },
    ]);

    expect(runTool(kg, { name: "get_player", args: { name: "Zzz" } })).toMatchObject({ found: 0, facts: [] });
  });

  it("cites season points and form, news with its return date, recent games, set pieces and an away fixture", () => {
    const r = runTool(rich, { name: "get_player", args: { name: "O'Reilly" } });
    expect(r.facts.map((f) => f.text)).toEqual([
      "O'Reilly (Nico O'Reilly, MUN, MID): injured, 0% chance of playing next round; 31 points this season, form 4.2; FPL expects 5.0 points next gameweek; price £8.0m.",
      "News: “Knee injury - Expected back 31 Oct”, expected back 2026-10-31.",
      "Played 5 of the last 6 gameweeks (4 starts), 22 points; 9.0 defensive contributions per 90.",
      "Owned by 3% of FPL managers.",
      "First choice for penalties.",
      "GW8: away at ARS, difficulty ?.",
    ]);
  });

  it("describes a player with no name, club, position, status, price or ownership without breaking", () => {
    const gameweeks = [{ id: 8, deadline: "2026-10-23T17:30:00Z", is_next: true, finished: false }];
    const r = runTool(buildKg({ teams: [], players: [sparse], fixtures: [], gameweeks, newsFacts: [] }), {
      name: "get_player",
      args: { name: "#6" }, // the id fallback is the only name it has
    });
    expect(r.player).toEqual({ id: 6, name: "#6", club: "?", pos: "?" });
    expect(r.facts.map((f) => f.text)).toEqual([
      "#6 (#6, ?, ?): status unknown, 75% chance of playing next round; FPL expects 0.0 points next gameweek; price £0.0m.",
      "GW8: no match.",
    ]);
  });
});
