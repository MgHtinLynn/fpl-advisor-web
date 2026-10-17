// History (pure): the season from the manager's FPL record, the decision log from this device, and what each
// move or suggestion scored afterwards (PLAN §5 History).
import type { Decision, Feedback, PastGw, Suggestion } from "./contracts";
import { cardsOf, CHIP_NAMES, type Card } from "./dashboard/suggestions";

/** gw → player id → FPL points. A gameweek is present only once its stats are loaded. */
export type Points = Map<number, Map<number, number>>;
/** value null with `left` = pending (that many gameweeks still to finish); null alone = "—". */
export type Outcome = { value: number | null; left?: number };
export type Move = { outId: number; inId: number };

export type SeasonRow = PastGw & { after1: Outcome; after3: Outcome; captainPoints: number | null };

export type Entry = {
  id: string;
  gw: number;
  rank?: number;
  kind: "transfer" | "save" | "captain" | "chip";
  title: string;
  sub: string;
  confidence: string;
  decision: Decision | "ignored";
  after1: Outcome;
  after3: Outcome;
  rechecked: boolean;
  /** Whether FPL shows the move (transfer) or captain was actually made; undefined until the gameweek finishes. */
  made?: boolean;
};

const NONE: Outcome = { value: null };

/** The latest finished gameweek in the manager's record (0 before any). */
export const lastFinished = (past: PastGw[]) => past.reduce((m, p) => Math.max(m, p.gw), 0);

/**
 * Points of the players bought minus the players sold over gameweeks gw..gw+span−1, minus the hit. A chain in one
 * week (A → B, B → C) telescopes to C − A.
 * ponytail: both players count for the whole span whatever happened next (sold again, benched, auto-subbed), and
 * bench, captain and Bench Boost multipliers are ignored. Exact per-squad scoring needs every week's picks.
 */
export function swing(pts: Points, last: number, gw: number, moves: Move[], hit: number, span: number): Outcome {
  const end = Math.min(gw + span - 1, 38);
  if (end > last) return { value: null, left: end - last };
  let value = -hit;
  for (let g = gw; g <= end; g++) {
    const week = pts.get(g);
    if (!week) return NONE; // finished, but its stats aren't loaded
    for (const m of moves) value += (week.get(m.inId) ?? 0) - (week.get(m.outId) ?? 0);
  }
  return { value };
}

/** One row per finished gameweek, newest first. */
export function seasonRows(past: PastGw[], pts: Points): SeasonRow[] {
  const last = lastFinished(past);
  return [...past]
    .sort((a, b) => b.gw - a.gw)
    .map((p) => {
      const moved = p.transfers.length > 0 || p.hit > 0;
      // ponytail: a Free Hit squad reverts after one week, so only "after 1" means anything. Assumes FPL's
      // transfers/ endpoint lists Free Hit moves; if it doesn't, those weeks show no transfers.
      const after = (span: number) =>
        !moved || (p.chip === "freehit" && span > 1) ? NONE : swing(pts, last, p.gw, p.transfers, p.hit, span);
      return {
        ...p,
        after1: after(1),
        after3: after(3),
        captainPoints: p.captainId == null ? null : (pts.get(p.gw)?.get(p.captainId) ?? null),
      };
    });
}

const transferIds = (id: string): Move | null => {
  const m = /^t:(\d+)>(\d+)$/.exec(id);
  return m ? { outId: Number(m[1]), inId: Number(m[2]) } : null;
};

const KIND_ORDER: Record<Entry["kind"], number> = { transfer: 0, save: 0, captain: 1, chip: 2 };

/**
 * The decision log: per gameweek, the cards of the last stored version plus every card decided in any version of
 * that gameweek ("Mark as made" re-runs the advice for the new squad, so an accepted transfer leaves the newest
 * version). Undecided cards of superseded versions are dropped. `past` null = the FPL record isn't loaded.
 */
export function decisionRows(all: Suggestion[], feedback: Feedback[], past: PastGw[] | null, pts: Points): Entry[] {
  const last = past ? lastFinished(past) : 0;
  const record = new Map(past?.map((p) => [p.gw, p]));
  const rows: Entry[] = [];

  for (const gw of new Set(all.map((s) => s.gw))) {
    const versions = all.filter((s) => s.gw === gw);
    const ids = new Set(versions.map((s) => s.id));
    const fb = feedback.filter((f) => ids.has(f.suggestionId));
    const keep = new Set([...cardsOf(versions.at(-1)!).map((c) => c.id), ...fb.map((f) => f.candidateId)]);

    const newest = new Map<string, { card: Card; rank?: number }>();
    const rechecked = new Set<string>();
    for (const v of versions) {
      for (const card of cardsOf(v)) {
        if (!keep.has(card.id)) continue;
        const i = v.transfers.findIndex((t) => t.id === card.id);
        newest.set(card.id, { card, rank: i >= 0 ? i + 1 : undefined });
        if (card.recheck) rechecked.add(card.id);
      }
    }

    const finished = past != null && gw <= last;
    const p = record.get(gw);
    for (const [id, { card, rank }] of newest) {
      const base = {
        id,
        gw,
        rank,
        confidence: `${card.confidence.label} ${card.confidence.value.toFixed(2)}`,
        decision: fb.findLast((f) => f.candidateId === id)?.decision ?? ("ignored" as const),
        rechecked: rechecked.has(id),
      };
      const outcome = (moves: Move[], hit: number, span: number) =>
        past == null ? NONE : swing(pts, last, gw, moves, hit, span);

      if ("type" in card && card.type === "transfer") {
        const move = transferIds(id);
        rows.push({
          ...base,
          kind: "transfer",
          title: `${card.sell.name} → ${card.buy.name}`,
          sub: card.hit ? `${card.buy.meta} · −${card.hit} hit` : card.buy.meta,
          after1: move ? outcome([move], card.hit, 1) : NONE,
          // A Free Hit squad reverts after one week (same rule as seasonRows).
          after3: move && p?.chip !== "freehit" ? outcome([move], card.hit, 3) : NONE,
          // ponytail: only an exact out → in match counts, so a chain (A → X, X → B) reads as not made.
          made: finished && move ? !!p?.transfers.some((t) => t.outId === move.outId && t.inId === move.inId) : undefined,
        });
      } else if ("type" in card) {
        rows.push({ ...base, kind: "save", title: card.roll.name, sub: card.roll.meta, after1: NONE, after3: NONE });
      } else if ("captain" in card) {
        const sid = Number(id.slice(2));
        const yours = p?.captainId ?? null;
        const after1 = !finished
          ? outcome([], 0, 1) // pending
          : yours == null
            ? NONE
            : swing(pts, last, gw, [{ outId: yours, inId: sid }], 0, 1);
        rows.push({
          ...base,
          kind: "captain",
          title: `C: ${card.captain.name}`,
          sub: p?.captain ? `Captain · vs your pick, ${p.captain}` : card.captain.meta,
          after1,
          after3: NONE,
          made: finished && yours != null ? yours === sid : undefined,
        });
      } else {
        const play = id.endsWith(":play");
        rows.push({ ...base, kind: "chip", title: (play ? card.play : card.hold).name, sub: "Chip", after1: NONE, after3: NONE });
      }
    }
  }

  return rows.sort(
    (a, b) => b.gw - a.gw || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || (a.rank ?? 99) - (b.rank ?? 99),
  );
}

/** player_gw_stats rows per gameweek → Points. A gameweek is present only with rows, so one the collector hasn't
 *  filled shows "—", not a made-up 0. */
export const pointsFromRows = (weeks: (readonly [number, { player_id: number; points: number | null }[]])[]): Points =>
  new Map(
    weeks.filter(([, rows]) => rows.length).map(([gw, rows]) => [gw, new Map(rows.map((r) => [r.player_id, r.points ?? 0]))]),
  );

export type Filter = "all" | Entry["decision"] | "rechecked" | "captain";

export const matchesFilter = (e: Entry, f: Filter) =>
  f === "all" ? true : f === "rechecked" ? e.rechecked : f === "captain" ? e.kind === "captain" : e.decision === f;

/** +3, −2 (U+2212), 0 */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

export const outcomeText = ({ value, left }: Outcome) =>
  value != null ? signed(value) : left ? `Pending (${plural(left, "GW")} left)` : "—";

/** FPL's record wins over the button pressed: "if followed" marks a result the manager didn't get. */
export function outcomeNote(e: Pick<Entry, "kind" | "made" | "decision">) {
  const followed = e.made ?? e.decision === "accepted";
  return (e.kind === "transfer" || e.kind === "captain") && !followed ? "if followed" : undefined;
}

/** Only rows whose first-gameweek result is known: a pending one adds nothing and must not count as a 0. */
const tally = (xs: { after1: Outcome }[]) => {
  const known = xs.filter((x) => x.after1.value != null);
  return { total: known.reduce((t, x) => t + (x.after1.value ?? 0), 0), n: known.length };
};

/** The History summary tiles; `season` null = the FPL record isn't loaded. */
export function summarize(entries: Entry[], season: SeasonRow[] | null) {
  const count = (d: Entry["decision"]) => entries.filter((e) => e.decision === d).length;
  // FPL's record wins over the button pressed, as in the table: an accepted move FPL doesn't show isn't counted as
  // yours, and a rejected one you made anyway isn't "advice you rejected".
  const accepted = tally(entries.filter((e) => e.decision === "accepted" && e.kind === "transfer" && e.made !== false));
  // Every rejected suggestion with a result: transfers vs no transfer, captains vs your captain.
  const rejected = tally(entries.filter((e) => e.decision === "rejected" && e.made !== true));
  const rejectedNote = !rejected.n
    ? "No results for rejected advice yet."
    : rejected.total <= 0
      ? "if you had followed it. Rejecting was the right call."
      : `if you had followed it. Following it would have gained ${plural(rejected.total, "point")}.`;
  return {
    season: season && tally(season),
    counts: { accepted: count("accepted"), rejected: count("rejected"), ignored: count("ignored") },
    accepted,
    rejected: { ...rejected, note: rejectedNote },
  };
}

/** Facts read straight from the FPL record. */
export function profileFacts(past: PastGw[]) {
  const hits = past.filter((p) => p.hit > 0);
  const spent = hits.reduce((t, p) => t + p.hit, 0);
  const moves = past.reduce((t, p) => t + p.transfers.length, 0);
  const chips = past.filter((p) => p.chip).map((p) => `${CHIP_NAMES[p.chip!]} GW${p.gw}`);
  return [
    {
      label: "Points hits",
      value: `${hits.length} in ${plural(past.length, "GW")}`,
      note: spent ? `${spent} points spent on extra transfers.` : "You haven't paid for an extra transfer yet.",
    },
    {
      label: "Transfers",
      value: `${moves} in ${plural(past.length, "GW")}`,
      note: "Made in the FPL app, Wildcard and Free Hit weeks included.",
    },
    { label: "Chips used", value: chips.length ? chips.join(", ") : "None", note: "From your FPL history." },
  ];
}
