import { Button } from "@/components/ui/button";
import type { Filter } from "@/lib/history";
import { cn } from "@/lib/utils";

const FILTERS: [Filter, string][] = [
  ["all", "All"],
  ["accepted", "Accepted"],
  ["rejected", "Rejected"],
  ["ignored", "Ignored"],
  ["rechecked", "Re-checked"],
  ["captain", "Captain"],
];

export function DecisionFilter({ value, onChange }: { value: Filter; onChange: (f: Filter) => void }) {
  return (
    <div role="group" aria-label="Filter" className="flex flex-wrap gap-1.5">
      {FILTERS.map(([id, label]) => (
        <Button
          key={id}
          variant="outline"
          aria-pressed={value === id}
          onClick={() => onChange(id)}
          className={cn(
            "rounded-full px-3.5 text-meta",
            value === id ? "border-ink bg-ink text-white hover:bg-ink" : "font-medium",
          )}
        >
          {label}
        </Button>
      ))}
    </div>
  );
}
