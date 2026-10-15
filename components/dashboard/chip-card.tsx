import { OptionBox, SuggestionCard, type CardControls } from "./suggestion-card";
import type { ChipSuggestion } from "./sample";

export function ChipCard({ card, ctl }: { card: ChipSuggestion; ctl: CardControls }) {
  return (
    <SuggestionCard card={card} ctl={ctl}>
      <div className="flex flex-wrap gap-x-4.5 gap-y-3">
        <OptionBox tone="accent" label="Suggested" option={card.hold} />
        <OptionBox tone="muted" label="Instead" option={card.play} />
      </div>
      <p className="rounded-lg border border-warn-border bg-warn-subtle px-3.5 py-2.5 text-meta text-warn-ink">
        {card.note}
      </p>
    </SuggestionCard>
  );
}
