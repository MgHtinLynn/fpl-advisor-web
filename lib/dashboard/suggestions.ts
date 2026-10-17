// Dashboard helpers (pure): the stored Suggestion, reconsideration re-check notes, formatting.
import type { ChipName, Feedback, PendingMove, Suggestion, SuggestionBase, SuggestResponse } from "@/lib/contracts";
import type { Row } from "@/lib/database.types";
import type { Ranking } from "@/lib/llm/rank";

export const money = (n: number) => `£${n.toFixed(1)}m`;

export const CHIP_NAMES: Record<ChipName, string> = {
  wildcard: "Wildcard",
  freehit: "Free Hit",
  bboost: "Bench Boost",
  "3xc": "Triple Captain",
};

/** "Fri 15:00", Thailand time. */
const short = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Bangkok",
  weekday: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});
export const thaiShort = (iso: string) => short.format(Date.parse(iso)).replace(",", "");

export type Card = Suggestion["transfers"][number] | Suggestion["captain"] | NonNullable<Suggestion["chip"]>;

export const cardsOf = (s: Pick<Suggestion, "transfers" | "captain" | "chip">): Card[] =>
  [...s.transfers, s.captain, s.chip].filter((c): c is Card => c != null);

/** Players a card depends on: its candidate id ("t:401>355", "c:401"), its move and the "pl:" facts it cites. */
export function cardPlayerIds(card: SuggestionBase): number[] {
  const raw = [
    ...(/^(?:t:(\d+)>(\d+)|c:(\d+))$/.exec(card.id)?.slice(1) ?? []),
    card.move?.outId,
    card.move?.inId,
    ...card.evidence.map((e) => /^pl:(\d+)$/.exec(e.factId ?? "")?.[1]),
  ];
  return [...new Set(raw.filter((x) => x != null).map(Number))];
}

const moveIds = (moves: PendingMove[]) => moves.flatMap((m) => [m.outId, m.inId]).filter((x) => x != null);

export function toSuggestion(
  resp: SuggestResponse,
  r: Ranking,
  trigger: Suggestion["trigger"],
  pending: PendingMove[],
): Suggestion {
  const cards = { transfers: r.transfers, captain: r.captain, chip: r.chip };
  return {
    // randomUUID exists only in secure contexts (not on http://192.168.x.x when testing from a phone).
    id: crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`,
    gw: resp.gw,
    createdAt: resp.createdAt,
    trigger,
    mode: r.mode,
    llmCheckFailed: r.llmCheckFailed,
    ...cards,
    playerIds: [...new Set([...cardsOf(cards).flatMap(cardPlayerIds), ...moveIds(pending)])],
    pendingKey: movesKey(pending),
    model: r.model,
  };
}

/** The `changes` window a new version must re-check: after the previous version's data, up to its own. null for a
 *  first version or a re-rank of the same data. */
export const recheckWindow = (prev: Pick<Suggestion, "createdAt"> | undefined, createdAt: string) =>
  prev && createdAt > prev.createdAt ? { from: prev.createdAt, to: createdAt } : null;

export type Recheck = NonNullable<SuggestionBase["recheck"]>;
export type Change = Pick<Row<"changes">, "player_id" | "collected_at" | "field" | "old_value" | "new_value">;

/** Names for the re-check notes: the squad (pending moves applied) plus the players in moves. */
export function playerNames(squad: { id: number; name: string }[], moves: PendingMove[]) {
  const names = new Map(squad.map((p) => [p.id, p.name]));
  for (const m of moves) {
    if (m.outId != null && m.out) names.set(m.outId, m.out);
    if (m.inId != null && m.in) names.set(m.inId, m.in);
  }
  return names;
}

const STATUS: Record<string, string> = {
  a: "available",
  d: "doubtful",
  i: "injured",
  s: "suspended",
  u: "unavailable",
  n: "not in the squad",
};
// The collector's tracked fields, most telling first (fpl-advisor collector/main.go).
const FIELDS = ["chance_of_playing_next_round", "status", "news", "now_cost"];

function describe(name: string, field: string, from: string | null, to: string | null) {
  if (field === "chance_of_playing_next_round") return `${name}: ${from ?? 100}% → ${to ?? 100}% chance of playing`;
  if (field === "status") return `${name}: ${STATUS[from ?? ""] ?? from} → ${STATUS[to ?? ""] ?? to}`;
  if (field === "now_cost") return `${name}: price ${money(Number(from) / 10)} → ${money(Number(to) / 10)}`;
  return to ? `${name}: “${to}”` : `${name}: news cleared`;
}

/** One note per changed player from `changes` rows (oldest first): most telling field, first old → last new value. */
export function rechecksFromChanges(rows: Change[], names: Map<number, string>) {
  const out = new Map<number, Recheck>();
  for (const id of new Set(rows.map((r) => r.player_id))) {
    if (id == null) continue;
    const own = rows.filter((r) => r.player_id === id);
    const field = FIELDS.find((f) => own.some((r) => r.field === f));
    const same = own.filter((r) => r.field === field);
    const at = own.at(-1)?.collected_at;
    if (!field || !at) continue;
    out.set(id, {
      at: thaiShort(at),
      why: describe(names.get(id) ?? `Player ${id}`, field, same[0].old_value, same.at(-1)!.new_value),
    });
  }
  return out;
}

/** Marks every card that involves a changed player. Notes no card involves (the player dropped out of the cards)
 *  go on the top transfer card, so the banner still says why the cards changed. */
export function withRechecks(s: Suggestion, byPlayer: Map<number, Recheck>): Suggestion {
  if (!byPlayer.size) return s;
  const onCards = new Set(cardsOf(s).flatMap(cardPlayerIds));
  const loose = [...byPlayer].flatMap(([id, r]) => (onCards.has(id) ? [] : [r]));
  const mark = <C extends SuggestionBase>(c: C, extra: Recheck[] = []): C => {
    const hits = [...cardPlayerIds(c).flatMap((id) => byPlayer.get(id) ?? []), ...extra];
    if (!hits.length) return c;
    return { ...c, recheck: { at: hits[0].at, why: [...new Set(hits.map((h) => h.why))].join("; ") } };
  };
  return {
    ...s,
    transfers: s.transfers.map((t, i) => mark(t, i === 0 ? loose : [])),
    captain: mark(s.captain),
    chip: s.chip && mark(s.chip),
  };
}

/** The re-check notes already on a suggestion, per player, so a re-rank of the same answer keeps them. A card that
 *  names no player (the roll card) keeps its note under 0, which no card matches, so it lands on the top card again. */
export const rechecksOf = (s: Suggestion) =>
  new Map(
    cardsOf(s).flatMap((c) => {
      if (!c.recheck) return [];
      const ids = cardPlayerIds(c);
      return (ids.length ? ids : [0]).map((id) => [id, c.recheck!] as const);
    }),
  );

/** The moves the state route applies: transfers and chips (a captain move changes neither squad nor cards). */
export const serverMoves = (ms: PendingMove[]) => ms.filter((m) => m.chip != null || (m.outId != null && m.inId != null));
export const movesKey = (ms: PendingMove[]) =>
  serverMoves(ms)
    .map((m) => m.label)
    .join("|");

export const sameMove = (a: PendingMove, b: PendingMove) =>
  a.label === b.label || (a.outId != null && a.outId === b.outId && a.inId === b.inId);

/** True when `move` repeats a pending one, or sells or buys a player a pending transfer already sells or buys.
 *  Chains (A → B, then B → C) still pass. */
export const clashes = (pending: PendingMove[], move: PendingMove) =>
  pending.some(
    (m) => sameMove(m, move) || (move.outId != null && move.inId != null && (m.outId === move.outId || m.inId === move.inId)),
  );

/** One entry per (suggestion, candidate); the newest answer wins. */
export const upsertFeedback = (all: Feedback[], f: Feedback) => [
  ...all.filter((x) => x.suggestionId !== f.suggestionId || x.candidateId !== f.candidateId),
  f,
];
