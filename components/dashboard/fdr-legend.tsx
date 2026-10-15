import { FDR } from "./fixture-strip";

const WORD: Record<number, string> = { 1: " (easy)", 5: " (hard)" };

export function FdrLegend() {
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span className="mr-1">Fixture difficulty:</span>
      {([1, 2, 3, 4, 5] as const).map((n) => (
        <span key={n} className={`rounded-sm px-2 py-0.75 font-medium ${FDR[n]}`}>
          <span className="font-mono">{n}</span>
          {WORD[n]}
        </span>
      ))}
    </p>
  );
}
