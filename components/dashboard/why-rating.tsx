const HINT: Record<number, string> = { 1: "not at all", 5: "a lot" };

// Native radios: the transparent input covers its segment, so the global focus ring lands on it.
export function WhyRating({
  name,
  value,
  onChange,
}: {
  name: string;
  value?: number;
  onChange: (n: number) => void;
}) {
  return (
    <fieldset className="mt-1 flex min-w-0 flex-col gap-2">
      <legend className="mb-2 text-meta font-semibold text-ink-2">How much did this help you decide?</legend>
      <div className="flex flex-wrap gap-1.5">
        {[1, 2, 3, 4, 5].map((n) => (
          <label
            key={n}
            className="relative flex min-h-11 min-w-11 items-center justify-center rounded-md border border-border-control bg-card px-3 font-mono text-sm font-semibold hover:bg-muted has-checked:border-ink has-checked:bg-ink has-checked:text-white"
          >
            <input
              type="radio"
              name={name}
              value={n}
              checked={value === n}
              onChange={() => onChange(n)}
              className="absolute inset-0 cursor-pointer appearance-none rounded-md"
            />
            {n}
            {HINT[n] ? <span className="sr-only"> ({HINT[n]})</span> : null}
          </label>
        ))}
      </div>
      <p className="text-xs text-muted-foreground" aria-hidden="true">
        1 = not at all · 5 = a lot
      </p>
    </fieldset>
  );
}
