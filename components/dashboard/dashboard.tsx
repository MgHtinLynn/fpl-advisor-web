"use client";

import { useRef, useState } from "react";
import { CaptainCard } from "./captain-card";
import { ChatPanel } from "./chat-panel";
import { ChipCard } from "./chip-card";
import { FdrLegend } from "./fdr-legend";
import { GoalQuestionBanner } from "./goal-question-banner";
import { PendingMovesBar } from "./pending-moves-bar";
import { ReconsiderationBanner } from "./reconsideration-banner";
import { SquadTable } from "./squad-table";
import { StatusStrip } from "./status-strip";
import { SuggestionCard, TransferBody, type CardControls } from "./suggestion-card";
import {
  CANDIDATES,
  CAPTAIN,
  CHECKING_REPLY,
  CHIP,
  MESSAGES,
  SQUAD,
  STATUS,
  surname,
  TRANSFERS,
  type Decision,
  type Goal,
  type Message,
  type PendingMove,
  type Player,
  type SuggestionBase,
} from "./sample";

const byName = (name?: string) => [...SQUAD, ...CANDIDATES].find((p) => p.name === name)!;

/** Client boundary. Phase 1 keeps everything in React state; IndexedDB (lib/store) comes in phase 3. */
export function Dashboard() {
  const [open, setOpen] = useState<string | null>("1");
  const [decisions, setDecisions] = useState<Record<string, Decision>>({});
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [pending, setPending] = useState<PendingMove[]>([]);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>(MESSAGES);
  const [showChoices, setShowChoices] = useState(true);
  const chatInput = useRef<HTMLInputElement>(null);

  // ponytail: sample pending overlay (swap in place, bank, free transfers); lib/advisor/state.ts owns it from phase 3.
  const transfers = pending.filter((m) => m.out);
  const squad = transfers.reduce(
    (sq: Player[], m) => sq.map((p) => (p.name === m.out ? { ...byName(m.in), bench: p.bench, pending: true } : p)),
    SQUAD,
  );
  const bank = transfers.reduce((b, m) => {
    const out = byName(m.out);
    return b + (out.sell ?? out.price) - byName(m.in).price;
  }, STATUS.bank);

  const ctl = (card: SuggestionBase): CardControls => ({
    open: open === card.id,
    decision: decisions[card.id],
    rating: ratings[card.id],
    made: pending.some((m) => m.label === card.move?.label),
    toggle: () => setOpen(open === card.id ? null : card.id),
    decide: (d) => {
      setDecisions((all) => ({ ...all, [card.id]: d }));
      if (d === "rejected" && card.move) setPending((all) => all.filter((m) => m.label !== card.move!.label));
    },
    rate: (n) => setRatings((all) => ({ ...all, [card.id]: n })),
    ask: () => {
      setDraft(`About ${card.ask}: `);
      chatInput.current?.focus();
    },
    markMade: () => {
      const move = card.move;
      if (move) setPending((all) => [...all, move]);
    },
  });

  return (
    <>
      <StatusStrip
        bank={bank}
        freeTransfers={Math.max(0, STATUS.freeTransfers - transfers.length)}
        squadValue={squad.reduce((v, p) => v + p.price, 0)}
        pendingCount={transfers.length}
      />
      <ReconsiderationBanner />

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 grow-999 basis-160 flex-col gap-7">
          <section id="suggestions" aria-labelledby="sugg-h" className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
              <h2 id="sugg-h" className="text-section font-bold tracking-[-0.01em]">
                Suggestions for Gameweek {STATUS.gw}
              </h2>
              <p className="text-sm text-muted-foreground">
                Three ranked transfer options, a captain and a chip decision. You make the final moves in the FPL app.
              </p>
            </div>
            <GoalQuestionBanner goal={goal} onAnswer={setGoal} />
            {TRANSFERS.map((card) => (
              <SuggestionCard key={card.id} card={card} ctl={ctl(card)}>
                <TransferBody card={card} />
              </SuggestionCard>
            ))}
            <CaptainCard card={CAPTAIN} ctl={ctl(CAPTAIN)} />
            <ChipCard card={CHIP} ctl={ctl(CHIP)} />
          </section>

          <section aria-labelledby="squad-h" className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
              <h2 id="squad-h" className="text-section font-bold tracking-[-0.01em]">
                Your squad
              </h2>
              <p className="text-sm text-muted-foreground">
                Availability from FPL news · next 5 fixtures, difficulty 1 (easy) to 5 (hard)
              </p>
            </div>
            <PendingMovesBar
              pending={pending}
              squad={squad}
              onUndo={(label) => setPending((all) => all.filter((m) => m.label !== label))}
              onAdd={(out, inn) =>
                setPending((all) => [
                  ...all,
                  { label: `${surname(out.name)} → ${surname(inn.name)}`, out: out.name, in: inn.name },
                ])
              }
            />
            <SquadTable players={squad} />
            <FdrLegend />
          </section>
        </div>

        <ChatPanel
          messages={messages}
          showChoices={showChoices}
          draft={draft}
          inputRef={chatInput}
          onDraft={setDraft}
          onSend={() => {
            const text = draft.trim();
            if (!text) return;
            setDraft("");
            setMessages((all) => [...all, { who: "user", text }, CHECKING_REPLY]);
          }}
          onChoose={(c) => {
            setShowChoices(false);
            setMessages((all) => [...all, { who: "user", text: c.label }, { who: "agent", text: c.reply, sources: c.sources }]);
            chatInput.current?.focus(); // the choice buttons are gone
          }}
        />
      </div>
    </>
  );
}
