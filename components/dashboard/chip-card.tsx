import { OptionBox, SuggestionCard, type CardProps } from "./suggestion-card";
import type { ChipSuggestion } from "@/lib/contracts";

export function ChipCard({ card, ...rest }: CardProps<ChipSuggestion>) {
  // The id says which option the advisor suggests ("chip:bboost:play" or "chip:bboost:hold").
  const [suggested, instead] = card.id.endsWith(":play") ? [card.play, card.hold] : [card.hold, card.play];
  return (
    <SuggestionCard card={card} {...rest}>
      <div className="flex flex-wrap gap-x-4.5 gap-y-3">
        <OptionBox tone="accent" label="Suggested" option={suggested} />
        <OptionBox tone="muted" label="Instead" option={instead} />
      </div>
      <p className="rounded-lg border border-warn-border bg-warn-subtle px-3.5 py-2.5 text-meta text-warn-ink">
        {card.note}
      </p>
    </SuggestionCard>
  );
}
