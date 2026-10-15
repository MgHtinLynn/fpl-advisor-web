import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import type { Decision, Entry } from "./sample";

/** +3, −2 (U+2212), 0 */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

const DECISION: Record<Decision, { label: string; className: string }> = {
  accepted: { label: "Accepted", className: "bg-decision-accepted text-decision-accepted-fg" },
  rejected: { label: "Rejected", className: "bg-decision-rejected text-decision-rejected-fg" },
  // White on white: the border keeps the badge visible.
  ignored: { label: "Ignored", className: "border border-border-control bg-decision-ignored text-decision-ignored-fg" },
};

const cell = "px-1.5 py-3 first:pl-4.5 last:pr-4.5";
// <th> has UA bold + centred text; reset it per cell.
const head = `${cell} text-left font-semibold`;

function OutcomeCell({ value, left, hypothetical }: { value: number | null; left?: number; hypothetical: boolean }) {
  const color =
    value == null ? "text-muted-foreground" : value > 0 ? "text-delta-up" : value < 0 ? "text-delta-down" : "text-delta-zero";
  return (
    <td className={cell}>
      <div className="flex flex-col gap-px">
        <span className={cn("font-mono text-sm font-semibold", color)}>
          {value != null ? signed(value) : left ? `Pending (${left} GW left)` : "—"}
        </span>
        {hypothetical && value != null ? <span className="text-2xs text-muted-foreground">if followed</span> : null}
      </div>
    </td>
  );
}

export function DecisionTable({ rows, emptyText }: { rows: Entry[]; emptyText: string }) {
  return (
    <div
      role="region"
      aria-label="Decision log table"
      tabIndex={0}
      className="overflow-x-auto rounded-xl border bg-card"
    >
      <table aria-labelledby="log-h" className="w-full min-w-[886px] table-fixed border-collapse">
        <thead className="border-b border-divider bg-muted text-xs tracking-label text-muted-foreground uppercase">
          <tr>
            <th scope="col" className={cn(head, "w-[94px]")}>GW</th>
            <th scope="col" className={head}>Suggestion</th>
            <th scope="col" className={cn(head, "w-[132px]")}>Confidence</th>
            <th scope="col" className={cn(head, "w-[132px]")}>You</th>
            <th scope="col" className={cn(head, "w-[112px]")}>After 1 GW</th>
            <th scope="col" className={cn(head, "w-[144px]")}>After 3 GWs</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => {
            const hypothetical = r.kind !== "save" && r.decision !== "accepted";
            return (
              <tr key={`${r.gw}-${r.kind}-${r.rank ?? 0}`} className="border-b border-divider-row">
                <td className={cn(cell, "font-mono text-sm font-semibold")}>
                  GW{r.gw} {r.rank ? <span className="font-normal text-muted-foreground">#{r.rank}</span> : null}
                </td>
                <th scope="row" className={cn(cell, "text-left font-normal")}>
                  <div className="flex flex-col gap-[3px]">
                    <span className="text-row font-semibold">{r.title}</span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span>{r.sub}</span>
                      {r.rechecked ? (
                        <Badge variant="warn" className="px-1.75 py-0.5">
                          Re-checked
                        </Badge>
                      ) : null}
                    </span>
                  </div>
                </th>
                <td className={cn(cell, "font-mono text-meta")}>{r.confidence}</td>
                <td className={cell}>
                  <Badge variant="plain" className={cn("font-semibold", DECISION[r.decision].className)}>
                    {DECISION[r.decision].label}
                  </Badge>
                </td>
                <OutcomeCell value={r.after1} hypothetical={hypothetical} />
                <OutcomeCell value={r.after3} left={r.left} hypothetical={hypothetical} />
              </tr>
            );
          })}
          {rows.length === 0 ? (
            <tr>
              <td colSpan={6} className="px-4.5 py-8 text-center text-sm text-muted-foreground">
                {emptyText}
              </td>
            </tr>
          ) : null}
        </tbody>
      </table>
    </div>
  );
}
