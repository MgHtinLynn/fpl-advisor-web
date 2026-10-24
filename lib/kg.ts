// Knowledge graph over public FPL rows (ARCHITECTURE §3.2–3.5). Pure: rows in, Maps out, no I/O.
// Every returned item carries a `fact` id ("fx:71", "pl:9", "nf:3", "gw:8", "ra:9") that explanations cite.
import type { Database, Row } from "./database.types";

// Only the columns the KG reads: lib/kg-load.ts selects exactly these, and tsc fails if the two drift apart.
type Fixture = Pick<Row<"fixtures">, "id" | "gw" | "home_id" | "away_id" | "home_difficulty" | "away_difficulty" | "kickoff">;
type NewsFact = Pick<Row<"news_facts">, "id" | "player_id" | "source_text" | "kind" | "expected_return" | "method">;
export type KgPlayer = Pick<
  Row<"players">,
  "id" | "web_name" | "first_name" | "second_name" | "team_id" | "position" | "now_cost" | "status" | "news" | "chance_next"
  | "ep_next" | "cost_change_start" | "minutes" | "selected_pct" | "form" | "total_points" | "penalties_order"
  | "corners_order" | "direct_freekicks_order"
>;

export type KgRows = {
  teams: Pick<Row<"teams">, "id" | "short_name">[];
  players: KgPlayer[];
  fixtures: Fixture[];
  gameweeks: Pick<Row<"gameweeks">, "id" | "deadline" | "is_next" | "finished">[];
  newsFacts: NewsFact[];
  /** player_recent_apps (last 8 finished gameweeks); optional so hand-built test KGs can leave it out. */
  recentApps?: Database["public"]["Views"]["player_recent_apps"]["Row"][];
};

export type Kg = ReturnType<typeof buildKg>;

const time = (iso: string | null) => Date.parse(iso ?? "") || 0;

export function buildKg({ teams, players, fixtures, gameweeks, newsFacts, recentApps = [] }: KgRows) {
  // Scheduled fixtures per team, in kickoff order. Unscheduled ones (gw null) are left out.
  const fixturesByTeam = new Map<number, Fixture[]>();
  for (const f of [...fixtures].sort((a, b) => time(a.kickoff) - time(b.kickoff))) {
    if (f.gw == null || f.home_id == null || f.away_id == null) continue;
    for (const team of [f.home_id, f.away_id]) {
      const list = fixturesByTeam.get(team);
      if (list) list.push(f);
      else fixturesByTeam.set(team, [f]);
    }
  }

  // One fact per (player, source_text) (unique in the DB); a fact counts only while it is the player's current news.
  const newsByText = new Map(newsFacts.map((n) => [`${n.player_id}|${n.source_text}`, n]));

  return {
    teams: new Map(teams.map((t) => [t.id, t])),
    players: new Map(players.map((p) => [p.id, p])),
    gameweeks: new Map(gameweeks.map((g) => [g.id, g])),
    fixturesByTeam,
    newsByText,
    recent: new Map(recentApps.map((r) => [r.player_id, { fact: `ra:${r.player_id}`, ...r }])),
  };
}

/** The team's next `n` gameweeks from `fromGw` (stops after the last gameweek): 0 fixtures = blank, 2+ = double. */
export function nextFixtures(kg: Kg, teamId: number, fromGw: number, n = 5) {
  const own = kg.fixturesByTeam.get(teamId) ?? [];
  const slots = [];
  for (let gw = fromGw; gw < fromGw + n && kg.gameweeks.has(gw); gw++) {
    const fixtures = own
      .filter((f) => f.gw === gw)
      .map((f) => {
        const home = f.home_id === teamId;
        const opponentId = (home ? f.away_id : f.home_id)!; // buildKg drops fixtures without both teams
        return {
          fact: `fx:${f.id}`,
          fixtureId: f.id,
          opponentId,
          opponentShort: kg.teams.get(opponentId)?.short_name ?? "?",
          home,
          difficulty: home ? f.home_difficulty : f.away_difficulty,
        };
      });
    slots.push({ fact: `gw:${gw}`, gw, fixtures, blank: fixtures.length === 0, double: fixtures.length > 1 });
  }
  return slots;
}

/** Status, chance of playing next round (null = no flag) and news, plus the fact extracted from that news. */
export function availability(kg: Kg, playerId: number) {
  const p = kg.players.get(playerId);
  if (!p) return null;
  const nf = p.news ? kg.newsByText.get(`${p.id}|${p.news}`) : undefined;
  return {
    fact: `pl:${p.id}`,
    status: p.status,
    chance: p.chance_next,
    news: p.news,
    newsFact: nf ? { fact: `nf:${nf.id}`, ...nf } : null,
  };
}

const SET_PIECES = [
  ["penalties_order", "penalties"],
  ["corners_order", "corners"],
  ["direct_freekicks_order", "direct free kicks"],
] as const;

/** The set pieces the player is FPL's first choice for: "penalties", "corners", "direct free kicks". */
export function setPieces(kg: Kg, playerId: number) {
  const p = kg.players.get(playerId);
  return p ? SET_PIECES.filter(([col]) => p[col] === 1).map(([, name]) => name) : [];
}

/** Per 90 over the recent window, where FPL scores it: xGC for GK and DEF, defensive contributions for outfielders. */
export function defence(kg: Kg, playerId: number) {
  const pos = kg.players.get(playerId)?.position;
  const r = kg.recent.get(playerId);
  if (!r?.minutes) return [];
  const per90 = (n: number) => ((n * 90) / r.minutes).toFixed(1);
  return [
    ...(pos === 1 || pos === 2 ? [`${per90(r.xgc)} xGC per 90`] : []),
    ...(pos !== 1 ? [`${per90(r.def_contrib)} defensive contributions per 90`] : []),
  ];
}

/** How many of `playerIds` play for `teamId` (FPL allows 3 per club). */
export const clubCount = (kg: Kg, playerIds: number[], teamId: number) =>
  playerIds.filter((id) => kg.players.get(id)?.team_id === teamId).length;
