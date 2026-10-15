import { Badge } from "@/components/ui/badge";
import type { ManagerState } from "@/lib/contracts";
import { CHIP_NAMES, money } from "@/lib/dashboard/suggestions";
import { thaiTime, useNextDeadline } from "@/lib/use-next-deadline";
import { cn } from "@/lib/utils";

const TILE = "flex flex-col gap-1 rounded-xl border bg-card px-4.5 py-4";
const LABEL = "text-xs tracking-label text-muted-foreground uppercase";
const VALUE = "font-mono text-2xl font-semibold";

/** Bank, free transfers and squad value include the pending moves (the server applies them). */
export function StatusStrip({ state }: { state: ManagerState }) {
  const n = state.pendingApplied;
  const note = n ? (
    <dd className="text-xs text-muted-foreground">
      includes {n} pending move{n > 1 ? "s" : ""}
    </dd>
  ) : null;

  // The countdown comes from Supabase (refreshed every 5 minutes); the date from the manager state.
  const next = useNextDeadline();
  const left = next?.gw === state.gw ? ` · ${next.left}` : "";

  return (
    <section aria-label="Gameweek status">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        <div className="flex flex-col gap-1 rounded-xl bg-ink px-4.5 py-4 text-white">
          <dt className="text-xs tracking-label text-on-ink-muted uppercase">Gameweek {state.gw} deadline</dt>
          <dd className="text-xl font-semibold">{thaiTime(Date.parse(state.deadline))}</dd>
          <dd className="text-meta text-on-ink-muted">Thailand time{left}</dd>
        </div>
        <div className={TILE}>
          <dt className={LABEL}>Bank</dt>
          <dd className={VALUE}>{money(state.bank)}</dd>
          {note}
        </div>
        <div className={TILE}>
          <dt className={LABEL}>Free transfers</dt>
          <dd className={VALUE}>{state.freeTransfers}</dd>
          {note}
        </div>
        <div className={TILE}>
          <dt className={LABEL}>Squad value</dt>
          <dd className={VALUE}>{money(state.squadValue)}</dd>
          {note}
        </div>
        <div className={cn(TILE, "gap-1.5")}>
          <dt className={LABEL}>Chips available</dt>
          {state.chipsLeft.length ? (
            <dd className="flex flex-wrap gap-1.5">
              {state.chipsLeft.map((c) => (
                <Badge key={c} variant="neutral" className="px-2 py-0.75 text-foreground">
                  {CHIP_NAMES[c]}
                </Badge>
              ))}
            </dd>
          ) : (
            <dd className="text-sm text-muted-foreground">None left in this half of the season</dd>
          )}
        </div>
      </dl>
    </section>
  );
}
