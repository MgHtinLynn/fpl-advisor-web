export function ConfidenceMeter({ label, value }: { label: string; value: number }) {
  const pct = Math.round(value * 100);
  return (
    <div className="flex min-w-50 items-center gap-2.5">
      <span className="text-meta text-ink-3" aria-hidden="true">
        Confidence
      </span>
      <div
        role="img"
        aria-label={`Confidence ${pct} percent`}
        className="h-2 grow basis-20 overflow-hidden rounded-full bg-divider"
      >
        <div className="h-2 rounded-full bg-primary" style={{ width: `${pct}%` }} />
      </div>
      <span className="font-mono text-meta font-semibold whitespace-nowrap">
        {label} {value.toFixed(2)}
      </span>
    </div>
  );
}
