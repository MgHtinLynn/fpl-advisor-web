export function ReconsiderationBanner() {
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
          R. Calder’s status changed at 15:00 Fri (75% → 50% chance of playing), so suggestion #1 was re-checked.
        </strong>{" "}
        The advisor re-runs only when the data changes.
      </p>
      <a href="#card-1" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold text-warn hover:text-warn-text">
        See what changed
      </a>
    </section>
  );
}
