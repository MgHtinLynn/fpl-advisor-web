// Dashboard helpers (pure): the stored Suggestion, reconsideration re-check notes, pending moves, feedback, formatting.
import type {
  ChipName,
  ChipSuggestion,
  Decision,
  Feedback,
  ManagerState,
  PendingMove,
  Pos,
  Suggestion,
  SuggestionBase,
  SuggestResponse,
} from "@/lib/contracts";
import type { Row } from "@/lib/database.types";
import type { Ranking } from "@/lib/llm/rank";
import { MAX_PENDING } from "@/lib/schemas/manager";

export const money = (n: number) => `${n < 0 ? "−" : ""}£${Math.abs(n).toFixed(1)}m`;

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
 *  first version or a re-rank of the same data. Compared as instants, to the millisecond (collector runs are an hour
 *  apart): the same time can read "…Z" or PostgREST's "….123456+00:00". */
export const recheckWindow = (prev: Pick<Suggestion, "createdAt"> | undefined, createdAt: string) =>
  prev && Date.parse(createdAt) > Date.parse(prev.createdAt) ? { from: prev.createdAt, to: createdAt } : null;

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

// A captain card's move (lib/advisor/suggest.ts) carries no ids, only its label.
const isCaptain = (m: PendingMove) => m.label.startsWith("Captain: ");

/** True when `move` repeats a pending one, sells or buys a player a pending transfer already sells or buys, or is a
 *  second captain for the gameweek (FPL has one). Chains (A → B, then B → C) still pass. */
export const clashes = (pending: PendingMove[], move: PendingMove) =>
  pending.some(
    (m) =>
      sameMove(m, move) ||
      (isCaptain(m) && isCaptain(move) && m.gw === move.gw) ||
      (move.outId != null && move.inId != null && (m.outId === move.outId || m.inId === move.inId)),
  );

/** Why `move` can't be added to the pending ones, or null when it can. */
export function canAddMove(pending: PendingMove[], move: PendingMove) {
  if (clashes(pending, move)) {
    return isCaptain(move)
      ? "A captain is already pending for this gameweek. Undo it first."
      : "This clashes with a pending move (the same move, or the same player sold or bought). Undo that move first.";
  }
  if (serverMoves([...pending, move]).length > MAX_PENDING) {
    return `You already have ${MAX_PENDING} pending transfer and chip moves.`;
  }
  return null;
}

/** One entry per (gameweek, candidate), the newest answer last. `versions` holds the ids of the gameweek's versions
 *  (a decision follows its candidate across them), so an answer given on an older one is replaced, not doubled. */
export const upsertFeedback = (all: Feedback[], f: Feedback, versions: Set<string>) => [
  ...all.filter(
    (x) => x.candidateId !== f.candidateId || (x.suggestionId !== f.suggestionId && !versions.has(x.suggestionId)),
  ),
  f,
];

// suggestRequestSchema's cap (lib/schemas/suggest.ts): past it, every /api/suggest call is a 400.
const MAX_FEEDBACK = 1000;

/** The feedback /api/suggest takes: the newest answer per (gameweek, candidate), at most the newest 1,000. Answers
 *  stored per version before 18 Oct 2026 can repeat a candidate; one whose version is gone keys by its own id. */
export function feedbackToPost(all: Feedback[], versions: Pick<Suggestion, "id" | "gw">[]) {
  const gwOf = new Map(versions.map((s) => [s.id, s.gw]));
  const seen = new Set<string>();
  return [...all]
    .reverse()
    .filter((f) => {
      const key = `${gwOf.get(f.suggestionId) ?? f.suggestionId}|${f.candidateId}`;
      return !seen.has(key) && Boolean(seen.add(key));
    })
    .slice(0, MAX_FEEDBACK)
    .reverse();
}

/** A decision follows its candidate across this gameweek's versions (`versions`: their ids), so a re-run keeps what
 *  you decided. */
export const feedbackFor = (feedback: Feedback[], versions: Set<string>, candidateId: string) =>
  feedback.findLast((f) => f.candidateId === candidateId && versions.has(f.suggestionId));

/** Rejecting a card whose move is pending undoes the move; anything else leaves the pending moves as they are. */
export const afterDecision = (pending: PendingMove[], move: PendingMove | undefined, d: Decision) =>
  d === "rejected" && move && pending.some((m) => sameMove(m, move)) ? pending.filter((m) => !sameMove(m, move)) : pending;

/** The gameweek a move made at `now` is for: the next one once the state's deadline has passed. */
export const moveGw = (st: Pick<ManagerState, "gw" | "deadline">, now = Date.now()) =>
  now >= Date.parse(st.deadline) ? Math.min(38, st.gw + 1) : st.gw;

/** Moves for a passed deadline are in the live picks by now (or were never made), so they go. */
export const currentMoves = (pending: PendingMove[], gw: number) => pending.filter((m) => (m.gw ?? 0) >= gw);

/** What a load runs, given this gameweek's latest stored version: a new suggestion (its trigger, and the re-check
 *  notes a re-rank keeps), or null to show the stored one as is unless reconsideration finds a change. A stored one
 *  is re-ranked when it fell back to rules while a key is connected (Gemini was busy, or the key came mid-run).
 *  ponytail: a key that keeps failing re-ranks, and stores a version, on every load. */
export function nextRun(
  latest: Suggestion | undefined,
  pending: PendingMove[],
  connected: boolean,
): { trigger: Suggestion["trigger"]; rechecks?: Map<number, Recheck> } | null {
  if (!latest) return { trigger: "initial" };
  // Built for other pending moves (a pending re-run was interrupted): its cards are for another squad.
  if ((latest.pendingKey ?? "") !== movesKey(pending)) return { trigger: "pending" };
  if (connected && latest.mode === "rule-only" && !latest.llmCheckFailed) {
    return { trigger: latest.trigger, rechecks: rechecksOf(latest) };
  }
  return null;
}

/** The ranking line under the suggestions heading. */
export function statusLine(busy: boolean, s: Suggestion | undefined, connected: boolean, error?: string) {
  if (busy) return s ? "Updating suggestions…" : "Working out your suggestions…";
  if (!s) return "";
  if (s.mode === "llm") return `Ranked by your AI (${s.model ?? "Gemini"})`;
  if (s.llmCheckFailed) return "Your AI’s answer failed a check, so these are ranked by rules";
  if (error) return `Ranked by rules · ${error}`;
  return connected ? "Ranked by rules" : "Ranked by rules · connect your Gemini key for explanations";
}

/** A card's line about your answer to it; `refused` says why "Mark as made" didn't add its move. */
export function cardStatus(v: { decision?: Decision; made: boolean; refused?: string }, hasMove: boolean) {
  if (v.decision === "rejected") return "Rejected · the advisor will learn from this.";
  if (v.decision !== "accepted") return "";
  if (v.made) return "Accepted · marked as made. It counts as pending until the deadline.";
  if (v.refused) return v.refused;
  return hasMove
    ? "Accepted · saved on this device. Make this change in the FPL app, then mark it as made."
    : "Accepted · saved on this device.";
}

/** The suggested chip option first: the id says which ("chip:bboost:play" or "chip:bboost:hold"). */
export const chipPick = (c: ChipSuggestion) => (c.id.endsWith(":play") ? [c.play, c.hold] : [c.hold, c.play]);

// ---------- the add-move form ----------
export type InPlayer = { id: number; name: string; club: string; price: number; pos: Pos };
type PlayerRow = Pick<Row<"players">, "id" | "web_name" | "now_cost" | "position"> & {
  teams: { short_name: string | null } | null;
};
const POS: Pos[] = ["GK", "DEF", "MID", "FWD"]; // players.position 1–4

/** `players` rows as the form lists them. One with no price or position is never offered (like the advisor's
 *  candidates): a missing price would go out as inCost 0 and credit the whole sale to the bank. */
export const toInPlayers = (rows: PlayerRow[]): InPlayer[] =>
  rows.flatMap((p) =>
    p.now_cost == null || p.position == null
      ? []
      : [
          {
            id: p.id,
            name: p.web_name ?? `Player ${p.id}`,
            club: p.teams?.short_name ?? "?",
            price: p.now_cost / 10,
            pos: POS[p.position - 1],
          },
        ],
  );

/** Who can come in for `out`: same position, not already in the squad. */
export const inOptions = (players: InPlayer[], squad: { id: number }[], out: { pos: Pos } | undefined) =>
  players.filter((c) => c.pos === out?.pos && !squad.some((p) => p.id === c.id));

/** The pending move for a sale and a buy, prices in integer tenths of £m (pendingMoveSchema). */
export const toMove = (out: { id: number; name: string; sell: number }, inn: InPlayer): PendingMove => ({
  label: `${out.name} → ${inn.name}`,
  out: out.name,
  in: inn.name,
  outId: out.id,
  inId: inn.id,
  inCost: Math.round(inn.price * 10),
  outSell: Math.round(out.sell * 10),
});
