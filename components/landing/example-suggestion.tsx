import { Badge } from "@/components/ui/badge";

// Fictional players, as on the canvas.
const EVIDENCE = [
  { src: "News", text: "Hamstring injury, 50% chance of playing" },
  { src: "Fixtures", text: "Next 3 for Haldane are easier: 2, 3, 2" },
  { src: "History", text: "You sold early in a similar case and gained 6 points" },
];

const BOX_LABEL = "text-2xs uppercase tracking-label";

export function ExampleSuggestion() {
  return (
    <figure className="flex min-w-0 grow basis-111.5 flex-col gap-4 rounded-[16px] border bg-card p-5.5">
      <div className="flex flex-wrap items-center gap-2.5">
        <Badge variant="ink">#1</Badge>
        <Badge>Example</Badge>
        <div className="flex-auto" />
        <span className="text-meta text-ink-3">
          Confidence <strong className="font-mono font-semibold text-foreground">Medium 0.68</strong>
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <div className="grow basis-41 rounded-lg bg-muted px-3 py-2.5">
          <div className={`${BOX_LABEL} text-muted-foreground`}>Sell</div>
          <div className="text-base font-semibold">R. Calder</div>
        </div>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-muted-foreground">
          <line x1="4" y1="12" x2="20" y2="12" />
          <polyline points="14 6 20 12 14 18" />
        </svg>
        <div className="grow basis-41 rounded-lg bg-accent px-3 py-2.5">
          <div className={`${BOX_LABEL} text-accent-foreground`}>Buy</div>
          <div className="text-base font-semibold">M. Haldane</div>
        </div>
      </div>
      <p className="text-meta font-semibold uppercase tracking-label text-muted-foreground">Why</p>
      <ul role="list" className="flex flex-col gap-2.5 text-sm">
        {EVIDENCE.map((e) => (
          <li key={e.src} className="flex items-baseline gap-2.5">
            <Badge variant="info" className="w-28 justify-start px-2 py-0.75">
              {e.src}
            </Badge>
            <span>{e.text}</span>
          </li>
        ))}
      </ul>
      <figcaption className="text-xs text-muted-foreground">
        <span className="sr-only">Example suggestion. </span>Sample data, fictional players.
      </figcaption>
    </figure>
  );
}
