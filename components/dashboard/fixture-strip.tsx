import type { Fdr, Fixture } from "@/lib/contracts";

export const FDR: Record<Fdr, string> = {
  1: "bg-fdr-1 text-fdr-1-fg",
  2: "bg-fdr-2 text-fdr-2-fg",
  3: "bg-fdr-3 text-fdr-3-fg",
  4: "bg-fdr-4 text-fdr-4-fg",
  5: "bg-fdr-5 text-fdr-5-fg",
};

const describe = (f: Fixture) => `${f.opp} ${f.home ? "at home" : "away"}, difficulty ${f.fdr}`;

function Cell({ f, small }: { f: Fixture; small?: boolean }) {
  return (
    <span aria-hidden="true" className={`block rounded-sm px-0.5 text-center ${small ? "text-2xs" : "py-1.25"} ${FDR[f.fdr]}`}>
      {f.opp} {f.home ? "H" : "A"} <span className="font-semibold">{f.fdr}</span>
    </span>
  );
}

/** Five <td>s, one per gameweek: difficulty colour plus digit, a dashed blank (—) or a stacked double (2×). */
export function FixtureStrip({ slots, gws }: { slots: Fixture[][]; gws: number[] }) {
  return slots.map((slot, i) => (
    <td key={gws[i]} className="px-0.5 py-2.5 font-mono text-xs font-medium last:pr-4.5">
      {slot.length === 0 ? (
        <>
          <span aria-hidden="true" className="block rounded-sm border border-dashed border-border-control py-1 text-center text-muted-foreground">
            —
          </span>
          <span className="sr-only">GW{gws[i]}: no match</span>
        </>
      ) : slot.length === 1 ? (
        <>
          <Cell f={slot[0]} />
          <span className="sr-only">{describe(slot[0])}</span>
        </>
      ) : (
        <div className="flex items-center gap-1">
          <span aria-hidden="true" className="text-2xs font-semibold text-ink-3">
            2×
          </span>
          <div className="flex grow flex-col gap-0.5">
            {slot.map((f, j) => (
              <Cell key={j} f={f} small />
            ))}
          </div>
          <span className="sr-only">
            GW{gws[i]}: two matches. {slot.map(describe).join("; ")}
          </span>
        </div>
      )}
    </td>
  ));
}
