import type { SuggestionBase } from "@/lib/contracts";

/** Shown only when a card carries a re-check note from browser reconsideration (PLAN §5 step 4). */
export function ReconsiderationBanner({ cards }: { cards: SuggestionBase[] }) {
  const rechecked = cards.filter((c) => c.recheck);
  if (!rechecked.length) return null;
  const first = rechecked[0];
  const why = [...new Set(rechecked.map((c) => c.recheck!.why))].join("; ");
  const which = rechecked.map((c) => (c.rank ? `suggestion #${c.rank}` : c.ask)).join(", ");

  return (
    <section
      aria-label="What changed"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-warn-border bg-warn-subtle px-4.5 py-3.5"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-warn" aria-hidden="true">
        <polyline points="23 4 23 10 17 10" />
        <path d="M20.5 15a9 9 0 1 1-2.1-9.4L23 10" />
      </svg>
      <p className="grow basis-105 text-sm leading-normal text-warn-ink">
        <strong>
          {why} (changed {first.recheck!.at}), so {which} {rechecked.length > 1 ? "were" : "was"} re-checked.
        </strong>{" "}
        The advisor re-runs only when the data changes.
      </p>
      <a
        href={`#${encodeURIComponent(`card-${first.id}`)}`}
        className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-warn hover:text-warn-text"
      >
        See what changed
      </a>
    </section>
  );
}
