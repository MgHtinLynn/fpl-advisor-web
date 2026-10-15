import { OptionBox, SuggestionCard, type CardProps } from "./suggestion-card";
import type { CaptainSuggestion } from "@/lib/contracts";

export function CaptainCard({ card, ...rest }: CardProps<CaptainSuggestion>) {
  return (
    <SuggestionCard card={card} {...rest}>
      <div className="flex flex-wrap gap-x-4.5 gap-y-3">
        <OptionBox tone="accent" label="Captain" option={card.captain} />
        <OptionBox tone="muted" label="Vice-captain" option={card.vice} />
      </div>
      <p className="text-sm">
        <span className="font-mono text-xl font-semibold">{card.points}</span>{" "}
        <span className="text-ink-3">{card.pointsLabel}</span>
      </p>
    </SuggestionCard>
  );
}
