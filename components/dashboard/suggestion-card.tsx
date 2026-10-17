import { useRef, type ReactNode } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ConfidenceMeter } from "./confidence-meter";
import { EvidenceList } from "./evidence-list";
import { WhyRating } from "./why-rating";
import type { Decision, Option, SuggestionBase, TransferSuggestion } from "@/lib/contracts";
import { money } from "@/lib/dashboard/suggestions";

/** What a card shows about your answer to it. */
export type CardView = { open: boolean; decision?: Decision; rating?: number; made: boolean };
/** Direct props, not inside `ctl`: the React Compiler treats functions in a prop object as callable during render. */
export type CardHandlers = {
  onToggle: (card: SuggestionBase) => void;
  onDecide: (card: SuggestionBase, d: Decision) => void;
  onRate: (card: SuggestionBase, n: number) => void;
  onAsk: (card: SuggestionBase) => void;
  onMarkMade: (card: SuggestionBase) => void;
};
export type CardProps<C extends SuggestionBase> = { card: C; ctl: CardView } & CardHandlers;

/** The card shell shared by transfer, captain and chip suggestions; the body comes in as children. */
export function SuggestionCard({
  card,
  ctl,
  children,
  onToggle,
  onDecide,
  onRate,
  onAsk,
  onMarkMade,
}: CardProps<SuggestionBase> & { children: ReactNode }) {
  const statusRef = useRef<HTMLParagraphElement>(null);
  const whyId = `why-${card.id}`;
  const status =
    ctl.decision === "rejected"
      ? "Rejected · the advisor will learn from this."
      : ctl.decision === "accepted"
        ? ctl.made
          ? "Accepted · marked as made. It counts as pending until the deadline."
          : card.move
            ? "Accepted · saved on this device. Make this change in the FPL app, then mark it as made."
            : "Accepted · saved on this device."
        : "";

  return (
    <article id={`card-${card.id}`} tabIndex={-1} className="flex flex-col gap-4 rounded-xl border bg-card p-5">
      <h3 className="sr-only">{card.rank ? `Suggestion #${card.rank}: ${card.kind}` : `${card.kind} suggestion`}</h3>
      <div className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          {card.rank ? (
            <Badge variant="ink">
              #{card.rank}
            </Badge>
          ) : null}
          {card.recheck ? <Badge variant="warn">Re-checked · {card.recheck.at}</Badge> : null}
          <Badge variant="neutral">{card.kind}</Badge>
          <div className="flex-auto" />
          <ConfidenceMeter {...card.confidence} />
        </div>
        {card.recheck ? <p className="text-meta text-muted-foreground">{card.recheck.why}</p> : null}
      </div>

      {children}

      <div id={whyId} hidden={!ctl.open} className="flex flex-col gap-2.5 border-t border-divider pt-3.5">
        <p className="text-meta font-semibold tracking-label text-muted-foreground uppercase">Why this suggestion</p>
        {card.why ? <p className="text-sm leading-normal">{card.why}</p> : null}
        <EvidenceList items={card.evidence} />
        <WhyRating name={`rating-${card.id}`} value={ctl.rating} onChange={(n) => onRate(card, n)} />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <Button variant="outline" aria-expanded={ctl.open} aria-controls={whyId} onClick={() => onToggle(card)}>
          {ctl.open ? "Hide reasons" : "Why?"}
        </Button>
        <Button onClick={() => onDecide(card, "accepted")}>Accept</Button>
        <Button variant="outline" onClick={() => onDecide(card, "rejected")}>
          Reject
        </Button>
        <Button variant="ghost-info" onClick={() => onAsk(card)}>
          Ask about this
        </Button>
        <div className="flex-auto" />
        <p ref={statusRef} role="status" tabIndex={-1} className="text-meta text-ink-2">
          {status}
        </p>
        {ctl.decision === "accepted" && card.move && !ctl.made ? (
          <Button
            variant="outline"
            onClick={() => {
              onMarkMade(card);
              statusRef.current?.focus();
            }}
          >
            Mark as made
          </Button>
        ) : null}
      </div>
    </article>
  );
}

/** The design's Sell (muted) and Buy (accent) boxes, reused for captain/vice and hold/play. */
export function OptionBox({ tone, label, option }: { tone: "muted" | "accent"; label?: string; option: Option }) {
  const accent = tone === "accent";
  return (
    <div className={`flex grow basis-50 flex-col gap-0.75 rounded-lg px-3.5 py-3 ${accent ? "bg-accent" : "bg-muted"}`}>
      {label ? (
        <p className={`text-xs tracking-label uppercase ${accent ? "text-primary-strong" : "text-muted-foreground"}`}>
          {label}
        </p>
      ) : null}
      <p className="text-lg font-semibold">{option.name}</p>
      <p className={`text-meta ${accent ? "text-ink-2" : "text-ink-3"}`}>{option.meta}</p>
      {option.trend ? (
        <p className={`text-xs ${accent ? "text-primary-strong" : "text-warn-text"}`}>Price: {option.trend}</p>
      ) : null}
    </div>
  );
}

function ArrowIcon() {
  return (
    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-muted-foreground" aria-hidden="true">
      <line x1="4" y1="12" x2="20" y2="12" />
      <polyline points="14 6 20 12 14 18" />
    </svg>
  );
}

/** Body of a transfer or save-the-transfer card. */
export function TransferBody({ card }: { card: TransferSuggestion }) {
  return (
    <>
      {card.type === "transfer" ? (
        <div className="flex flex-wrap items-center gap-x-4.5 gap-y-3">
          <OptionBox tone="muted" label="Sell" option={card.sell} />
          <ArrowIcon />
          <OptionBox tone="accent" label="Buy" option={card.buy} />
        </div>
      ) : (
        <div>
          <OptionBox tone="muted" option={card.roll} />
        </div>
      )}
      <div className="flex flex-wrap gap-x-7 gap-y-2.5 text-sm">
        <p>
          <span className="font-mono text-xl font-semibold">{card.gain}</span>{" "}
          <span className="text-ink-3">{card.gainLabel}</span>
        </p>
        <p>
          <span className="text-ink-3">Bank after:</span>{" "}
          <span className="font-mono font-semibold">{money(card.bankAfter)}</span>
        </p>
        {card.hit ? (
          <p className="font-semibold text-warn">
            Hit: <span className="font-mono">−{card.hit}</span>
          </p>
        ) : (
          <p>
            <span className="text-ink-3">Free transfers next GW:</span>{" "}
            <span className="font-mono font-semibold">{card.ftAfter}</span>
          </p>
        )}
      </div>
    </>
  );
}
