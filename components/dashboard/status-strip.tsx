import { Badge } from "@/components/ui/badge";
import { useNextDeadline } from "@/lib/use-next-deadline";
import { cn } from "@/lib/utils";
import { money, STATUS } from "./sample";

const TILE = "flex flex-col gap-1 rounded-xl border bg-card px-4.5 py-4";
const LABEL = "text-xs tracking-label text-muted-foreground uppercase";
const VALUE = "font-mono text-2xl font-semibold";

export function StatusStrip({
  bank,
  freeTransfers,
  squadValue,
  pendingCount,
}: {
  bank: number;
  freeTransfers: number;
  squadValue: number;
  pendingCount: number;
}) {
  const note = pendingCount ? (
    <dd className="text-xs text-muted-foreground">
      includes {pendingCount} pending move{pendingCount > 1 ? "s" : ""}
    </dd>
  ) : null;

  // Live from Supabase once loaded; the sample values until then, without a client, or on error.
  const next = useNextDeadline() ?? STATUS;

  return (
    <section aria-label="Gameweek status">
      <dl className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
        <div className="flex flex-col gap-1 rounded-xl bg-ink px-4.5 py-4 text-white">
          <dt className="text-xs tracking-label text-on-ink-muted uppercase">Gameweek {next.gw} deadline</dt>
          <dd className="text-xl font-semibold">{next.deadline}</dd>
          <dd className="text-meta text-on-ink-muted">Thailand time · {next.left}</dd>
        </div>
        <div className={TILE}>
          <dt className={LABEL}>Bank</dt>
          <dd className={VALUE}>{money(bank)}</dd>
          {note}
        </div>
        <div className={TILE}>
          <dt className={LABEL}>Free transfers</dt>
          <dd className={VALUE}>{freeTransfers}</dd>
          {note}
        </div>
        <div className={TILE}>
          <dt className={LABEL}>Squad value</dt>
          <dd className={VALUE}>{money(squadValue)}</dd>
          {note}
        </div>
        <div className={cn(TILE, "gap-1.5")}>
          <dt className={LABEL}>Chips available</dt>
          <dd className="flex flex-wrap gap-1.5">
            {STATUS.chips.map((c) => (
              <Badge key={c} variant="neutral" className="px-2 py-0.75 text-foreground">
                {c}
              </Badge>
            ))}
          </dd>
        </div>
      </dl>
    </section>
  );
}
