import type { Entry, SeasonRow } from "@/lib/history";
import { signed } from "./decision-table";

function StatTile({ label, value, note, valueClass }: { label: string; value: string | number; note: string; valueClass?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-4.5 py-4">
      <div className="text-xs tracking-label text-muted-foreground uppercase">{label}</div>
      <div className={`font-mono text-stat font-semibold ${valueClass ?? ""}`}>{value}</div>
      <div className="text-meta text-ink-3">{note}</div>
    </div>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Only rows whose first-gameweek result is known: a pending one adds nothing and must not count as a 0. */
const scored = <T extends { after1: { value: number | null } }>(xs: T[]) => xs.filter((x) => x.after1.value != null);
const sum = (xs: { after1: { value: number | null } }[]) => xs.reduce((t, x) => t + (x.after1.value ?? 0), 0);

function rejectedNote(withResult: Entry[], total: number) {
  if (withResult.length === 0) return "No results for rejected advice yet.";
  return total <= 0
    ? "if you had followed it. Rejecting was the right call."
    : `if you had followed it. Following it would have gained ${plural(total, "point")}.`;
}

export function HistorySummary({
  entries,
  season,
  noRecord,
}: {
  entries: Entry[];
  season: SeasonRow[] | null;
  /** Why there is no season yet: loading, no team ID, or a failed load. */
  noRecord: string;
}) {
  const count = (d: Entry["decision"]) => entries.filter((e) => e.decision === d).length;
  // FPL's record wins over the button pressed, as in the table: an accepted move FPL doesn't show isn't counted as
  // yours, and a rejected one you made anyway isn't "advice you rejected".
  const accepted = scored(entries.filter((e) => e.decision === "accepted" && e.kind === "transfer" && e.made !== false));
  // Every rejected suggestion with a result: transfers vs no transfer, captains vs your captain.
  const rejected = scored(entries.filter((e) => e.decision === "rejected" && e.made !== true));
  const rejectedTotal = sum(rejected);
  const moves = season ? scored(season) : [];

  return (
    <section aria-label="Summary" className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
      <StatTile
        label="Your FPL transfers"
        value={season ? `${signed(sum(moves))} pts` : "—"}
        valueClass="text-primary-strong"
        note={
          season
            ? `in the gameweek made, after hits, across ${plural(moves.length, "gameweek")}`
            : noRecord
        }
      />
      <StatTile
        label="Suggestions"
        value={entries.length}
        note={`${count("accepted")} accepted · ${count("rejected")} rejected · ${count("ignored")} ignored`}
      />
      <StatTile
        label="Accepted transfers"
        value={`${signed(sum(accepted))} pts`}
        valueClass="text-primary-strong"
        note={`in the first gameweek, across ${plural(accepted.length, "transfer")} with a result`}
      />
      <StatTile
        label="Advice you rejected"
        value={`${signed(rejectedTotal)} pts`}
        valueClass="text-warn-text"
        note={rejectedNote(rejected, rejectedTotal)}
      />
      <StatTile
        label="Re-checked by news"
        value={entries.filter((e) => e.rechecked).length}
        note="suggestions updated before the deadline"
      />
    </section>
  );
}
