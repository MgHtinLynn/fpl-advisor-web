const LINES = [
  "Your team ID, suggestions, decisions, pending moves, profile and chat are saved in this browser only. Export or delete them at any time. Your team ID passes through our server only to fetch your team from FPL, and is never stored.",
  "Our server stores public game data only: players, teams, fixtures and news.",
  "The AI model sees your squad, bank, free transfers, chips left, a summary of your past gameweeks and your chat questions. It never receives your name, team name or team ID.",
];

export function PrivacySection() {
  return (
    <section
      id="privacy"
      aria-labelledby="privacy-h"
      className="flex flex-wrap gap-7 rounded-2xl bg-ink p-8 text-white"
    >
      <div className="flex grow basis-70 flex-col gap-2.5">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="text-on-ink-accent">
          <rect x="5" y="11" width="14" height="10" rx="2" />
          <path d="M8 11V7a4 4 0 0 1 8 0v4" />
        </svg>
        <h2 id="privacy-h" className="text-stat font-bold">
          Your data stays with you
        </h2>
        <p className="text-row leading-[1.55] text-on-ink-muted">Your team belongs to you, not to us.</p>
      </div>
      <ol className="grow-2 basis-115 list-decimal space-y-3.5 pl-7 text-row marker:font-mono marker:text-on-ink-accent">
        {LINES.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ol>
    </section>
  );
}
