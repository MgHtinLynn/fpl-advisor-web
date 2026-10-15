import Link from "next/link";
import { SAMPLE_GOAL, SAMPLE_PROFILE } from "./sample";

// No "Reset profile": the server rebuilds the profile on every call, and Delete all covers it (PLAN §5).
export function ProfilePanel({ deleted }: { deleted: boolean }) {
  return (
    <section aria-labelledby="profile-h" className="flex flex-col gap-3.5 rounded-xl border bg-card p-4.5">
      <div className="flex flex-col gap-1">
        <h2 id="profile-h" className="text-lg font-bold">
          What the advisor has learned about you
        </h2>
        <p className="text-meta leading-[1.4] text-muted-foreground">
          Built from your FPL history and your accept / reject decisions. Used to shape the reasons on each suggestion.
        </p>
      </div>
      {deleted ? (
        <p className="text-sm leading-normal text-ink-2">Nothing learned yet. The advisor builds this from your next decisions.</p>
      ) : (
        <>
          <ul className="flex flex-col gap-3">
            {SAMPLE_PROFILE.map((p) => (
              <li key={p.label} className="flex flex-col gap-0.5 border-b border-divider-row pb-3">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-sm font-semibold">{p.label}</span>
                  <span className="font-mono text-meta font-semibold text-primary-strong">{p.value}</span>
                </div>
                <span className="text-meta leading-[1.45] text-ink-3">{p.note}</span>
              </li>
            ))}
          </ul>
          <p className="text-sm text-ink-2">
            Your goal: <span className="font-semibold text-foreground">{SAMPLE_GOAL}</span> ·{" "}
            <Link href="/dashboard">
              Change<span className="sr-only"> your goal</span>
            </Link>
          </p>
        </>
      )}
    </section>
  );
}
