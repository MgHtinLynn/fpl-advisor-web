import { SELECT } from "@/components/dashboard/add-move-form";
import type { Goal, PastGw } from "@/lib/contracts";
import { profileFacts } from "@/lib/history";

// ponytail: facts from the FPL record only. The profile learned from Accept / Reject decisions (/api/suggest's
// `profile`) replaces them in phase 4. No "Reset profile": Delete all covers it (PLAN §5).
export function ProfilePanel({
  past,
  noRecord,
  goal,
  onGoal,
}: {
  past: PastGw[] | null;
  noRecord: string;
  goal: Goal | null;
  onGoal: (g: Goal) => void;
}) {
  return (
    <section aria-labelledby="profile-h" className="flex flex-col gap-3.5 rounded-xl border bg-card p-4.5">
      <div className="flex flex-col gap-1">
        <h2 id="profile-h" className="text-lg font-bold">
          What the advisor knows about you
        </h2>
        <p className="text-meta leading-[1.4] text-muted-foreground">
          From your FPL record. Learning from your Accept / Reject decisions comes in a later update.
        </p>
      </div>
      {past ? (
        <ul className="flex flex-col gap-3">
          {profileFacts(past).map((p) => (
            <li key={p.label} className="flex flex-col gap-0.5 border-b border-divider-row pb-3">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-sm font-semibold">{p.label}</span>
                <span className="text-right font-mono text-meta font-semibold text-primary-strong">{p.value}</span>
              </div>
              <span className="text-meta leading-[1.45] text-ink-3">{p.note}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm leading-normal text-ink-2">{noRecord}</p>
      )}
      <div className="flex flex-col gap-1.5">
        <label htmlFor="goal" className="text-sm font-semibold">
          Your goal
        </label>
        <select id="goal" className={SELECT} value={goal ?? ""} onChange={(e) => onGoal(e.target.value as Goal)}>
          {goal ? null : (
            <option value="" disabled>
              Not set
            </option>
          )}
          <option value="rank">Protect my overall rank</option>
          <option value="rival">Chase a league rival</option>
        </select>
      </div>
    </section>
  );
}
