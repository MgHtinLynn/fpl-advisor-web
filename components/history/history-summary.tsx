import { signed } from "./decision-table";
import type { Entry } from "./sample";

function StatTile({ label, value, note, valueClass }: { label: string; value: string | number; note: string; valueClass?: string }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-4.5 py-4">
      <div className="text-xs tracking-label text-muted-foreground uppercase">{label}</div>
      <div className={`font-mono text-stat font-semibold ${valueClass ?? ""}`}>{value}</div>
      <div className="text-meta text-ink-3">{note}</div>
    </div>
  );
}

function rejectedNote(rejected: Entry[], total: number) {
  if (rejected.length === 0) return "No rejected advice yet.";
  return total <= 0
    ? "if you had followed it. Rejecting was the right call."
    : `if you had followed it. Following it would have gained ${total} point${total === 1 ? "" : "s"}.`;
}

export function HistorySummary({ entries }: { entries: Entry[] }) {
  const count = (d: Entry["decision"]) => entries.filter((e) => e.decision === d).length;
  const sum = (xs: Entry[]) => xs.reduce((t, e) => t + (e.after1 ?? 0), 0);
  const accepted = entries.filter((e) => e.decision === "accepted" && e.kind === "transfer");
  // Every rejected suggestion with an outcome: transfers vs no transfer, captains vs your captain.
  const rejected = entries.filter((e) => e.decision === "rejected");
  const rejectedTotal = sum(rejected);

  return (
    <section aria-label="Summary" className="grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-3">
      <StatTile
        label="Suggestions"
        value={entries.length}
        note={`${count("accepted")} accepted · ${count("rejected")} rejected · ${count("ignored")} ignored`}
      />
      <StatTile
        label="Accepted transfers"
        value={`${signed(sum(accepted))} pts`}
        valueClass="text-primary-strong"
        note={`in the first gameweek, across ${accepted.length} transfer${accepted.length === 1 ? "" : "s"}`}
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
