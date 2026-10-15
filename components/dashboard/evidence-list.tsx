import { Badge } from "@/components/ui/badge";
import type { Evidence } from "@/lib/contracts";

export function EvidenceList({ items }: { items: Evidence[] }) {
  return (
    <ul className="flex flex-col gap-2.5">
      {items.map((e, i) => (
        <li key={i} className="flex flex-wrap items-baseline gap-x-3 gap-y-1.5">
          <Badge variant="info" className="min-w-29.5 justify-start px-2 py-0.75">
            {e.src}
          </Badge>
          <div className="flex grow basis-80 flex-col gap-0.5">
            <p className="text-sm">{e.text}</p>
            <p className="text-xs text-muted-foreground">{e.meta}</p>
          </div>
        </li>
      ))}
    </ul>
  );
}
