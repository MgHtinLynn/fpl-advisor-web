import { useRef } from "react";
import { Button } from "@/components/ui/button";
import type { Goal } from "@/lib/contracts";

const SAVED: Record<Goal, string> = { rank: "protect my overall rank", rival: "chase a league rival" };

export function GoalQuestionBanner({ goal, onAnswer }: { goal: Goal | null; onAnswer: (g: Goal) => void }) {
  const statusRef = useRef<HTMLParagraphElement>(null);
  const answer = (g: Goal) => {
    onAnswer(g);
    statusRef.current?.focus(); // the buttons disappear; keep focus nearby
  };

  return (
    <div>
      {goal ? null : (
        <section
          aria-labelledby="goal-h"
          className="flex flex-col gap-2.5 rounded-xl border border-info-border bg-info-surface px-3.5 py-3"
        >
          <h3 id="goal-h" className="text-xs font-semibold tracking-label text-info-fg uppercase">
            The advisor needs your input
          </h3>
          <p className="text-sm leading-normal">Are you protecting your overall rank or chasing a league rival?</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="info" className="px-3.5" onClick={() => answer("rank")}>
              Protect my rank
            </Button>
            <Button variant="info-outline" className="px-3.5" onClick={() => answer("rival")}>
              Chase a rival
            </Button>
          </div>
        </section>
      )}
      <p ref={statusRef} role="status" tabIndex={-1} className="text-meta text-ink-2">
        {goal ? `Goal saved on this device: ${SAVED[goal]}.` : null}
      </p>
    </div>
  );
}
