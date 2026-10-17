import { plural, signed, summarize, type Entry, type SeasonRow } from "@/lib/history";

function StatTile({ label, value, note, valueClass }: { label: string; value: string | number; note: string; valueClass?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-4.5 py-4">
      <div className="text-xs tracking-label text-muted-foreground uppercase">{label}</div>
      <div className={`font-mono text-stat font-semibold ${valueClass ?? ""}`}>{value}</div>
      <div className="text-meta text-ink-3">{note}</div>
    </div>
  );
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
  const s = summarize(entries, season);

  return (
    <section aria-label="Summary" className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
      <StatTile
        label="Your FPL transfers"
        value={s.season ? `${signed(s.season.total)} pts` : "—"}
        valueClass="text-primary-strong"
        note={
          s.season
            ? `in the gameweek made, after hits, across ${plural(s.season.n, "gameweek")}`
            : noRecord
        }
      />
      <StatTile
        label="Suggestions"
        value={entries.length}
        note={`${s.counts.accepted} accepted · ${s.counts.rejected} rejected · ${s.counts.ignored} ignored`}
      />
      <StatTile
        label="Accepted transfers"
        value={`${signed(s.accepted.total)} pts`}
        valueClass="text-primary-strong"
        note={`in the first gameweek, across ${plural(s.accepted.n, "transfer")} with a result`}
      />
      <StatTile
        label="Advice you rejected"
        value={`${signed(s.rejected.total)} pts`}
        valueClass="text-warn-text"
        note={s.rejected.note}
      />
      <StatTile
        label="Re-checked by news"
        value={entries.filter((e) => e.rechecked).length}
        note="suggestions updated before the deadline"
      />
    </section>
  );
}
