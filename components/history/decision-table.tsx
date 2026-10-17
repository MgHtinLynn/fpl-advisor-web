import { Badge } from "@/components/ui/badge";
import { CHIP_NAMES } from "@/lib/dashboard/suggestions";
import type { Entry, Outcome, SeasonRow } from "@/lib/history";
import { cn } from "@/lib/utils";

/** +3, −2 (U+2212), 0 */
export const signed = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");

const DECISION: Record<Entry["decision"], { label: string; className: string }> = {
  accepted: { label: "Accepted", className: "bg-decision-accepted text-decision-accepted-fg" },
  rejected: { label: "Rejected", className: "bg-decision-rejected text-decision-rejected-fg" },
  // White on white: the border keeps the badge visible.
  ignored: { label: "Ignored", className: "border border-border-control bg-decision-ignored text-decision-ignored-fg" },
};

const cell = "px-1.5 py-3 first:pl-4.5 last:pr-4.5";
// <th> has UA bold + centred text; reset it per cell.
const head = `${cell} text-left font-semibold`;
const HEAD_ROW = "border-b border-divider bg-muted text-xs tracking-label text-muted-foreground uppercase";

function OutcomeCell({ outcome, note }: { outcome: Outcome; note?: string }) {
  const { value, left } = outcome;
  const color =
    value == null ? "text-muted-foreground" : value > 0 ? "text-delta-up" : value < 0 ? "text-delta-down" : "text-delta-zero";
  return (
    <td className={cell}>
      <div className="flex flex-col gap-px">
        <span className={cn("font-mono text-sm font-semibold", color)}>
          {value != null ? signed(value) : left ? `Pending (${left} GW${left === 1 ? "" : "s"} left)` : "—"}
        </span>
        {note && value != null ? <span className="text-2xs text-muted-foreground">{note}</span> : null}
      </div>
    </td>
  );
}

function EmptyRow({ span, text }: { span: number; text: string }) {
  return (
    <tr>
      <td colSpan={span} className="px-4.5 py-8 text-center text-sm text-muted-foreground">
        {text}
      </td>
    </tr>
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
        <thead className={HEAD_ROW}>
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
            // FPL's record wins over the button pressed: "if followed" marks a result the manager didn't get.
            const followed = r.made ?? r.decision === "accepted";
            const note = r.kind === "transfer" || r.kind === "captain" ? (followed ? undefined : "if followed") : undefined;
            return (
              <tr key={`${r.gw}-${r.id}`} className="border-b border-divider-row">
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
                      {r.kind === "transfer" && r.made != null ? (
                        <span>{r.made ? "Made in FPL" : "Not made in FPL"}</span>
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
                <OutcomeCell outcome={r.after1} note={note} />
                <OutcomeCell outcome={r.after3} note={note} />
              </tr>
            );
          })}
          {rows.length === 0 ? <EmptyRow span={6} text={emptyText} /> : null}
        </tbody>
      </table>
    </div>
  );
}

function MoveList({ row }: { row: SeasonRow }) {
  return (
    <ul className="flex flex-col gap-0.5">
      {row.transfers.map((t, i) => (
        <li key={i}>
          {t.out} → {t.in}
        </li>
      ))}
      {row.hit ? <li className="text-xs text-warn-text">−{row.hit} hit</li> : null}
    </ul>
  );
}

/** The manager's own gameweeks from FPL: what was done and what the transfers scored. */
export function SeasonTable({ rows }: { rows: SeasonRow[] }) {
  return (
    <div role="region" aria-label="Your season table" tabIndex={0} className="overflow-x-auto rounded-xl border bg-card">
      <table aria-labelledby="season-h" className="w-full min-w-[960px] table-fixed border-collapse">
        <thead className={HEAD_ROW}>
          <tr>
            <th scope="col" className={cn(head, "w-[70px]")}>GW</th>
            <th scope="col" className={cn(head, "w-[72px]")}>Points</th>
            <th scope="col" className={cn(head, "w-[118px]")}>Overall rank</th>
            <th scope="col" className={head}>Transfers</th>
            <th scope="col" className={cn(head, "w-[150px]")}>Captain</th>
            <th scope="col" className={cn(head, "w-[118px]")}>Chip</th>
            <th scope="col" className={cn(head, "w-[112px]")}>After 1 GW</th>
            <th scope="col" className={cn(head, "w-[144px]")}>After 3 GWs</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.gw} className="border-b border-divider-row">
              <th scope="row" className={cn(cell, "text-left font-mono text-sm font-semibold")}>
                GW{r.gw}
              </th>
              <td className={cn(cell, "font-mono text-sm font-semibold")}>{r.points}</td>
              <td className={cn(cell, "font-mono text-meta")}>{r.overallRank?.toLocaleString("en-US") ?? "—"}</td>
              <td className={cn(cell, "text-sm")}>
                {r.transfers.length > 3 ? (
                  // A Wildcard or Free Hit week lists every move (26 in one week is normal): folded by default.
                  <details>
                    <summary className="cursor-pointer">{r.transfers.length} transfers</summary>
                    <MoveList row={r} />
                  </details>
                ) : r.transfers.length ? (
                  <MoveList row={r} />
                ) : (
                  <span className="text-muted-foreground">None</span>
                )}
              </td>
              <td className={cn(cell, "text-sm")}>
                {r.captain ? (
                  <>
                    {r.captain}
                    {r.captainPoints != null ? (
                      <span className="text-muted-foreground"> · {r.captainPoints} pts</span>
                    ) : null}
                  </>
                ) : (
                  <span className="text-muted-foreground">—</span>
                )}
              </td>
              <td className={cn(cell, "text-sm")}>{r.chip ? CHIP_NAMES[r.chip] : <span className="text-muted-foreground">—</span>}</td>
              <OutcomeCell outcome={r.after1} />
              <OutcomeCell outcome={r.after3} />
            </tr>
          ))}
          {rows.length === 0 ? <EmptyRow span={8} text="No finished gameweeks in your FPL record yet." /> : null}
        </tbody>
      </table>
    </div>
  );
}
