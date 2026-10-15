import type { Ref } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { CHOICES, type Message } from "./sample";

type Choice = (typeof CHOICES.players)[number];

export function ChatPanel({
  messages,
  showChoices,
  draft,
  inputRef,
  onDraft,
  onSend,
  onChoose,
}: {
  messages: Message[];
  showChoices: boolean;
  draft: string;
  inputRef: Ref<HTMLInputElement>;
  onDraft: (text: string) => void;
  onSend: () => void;
  onChoose: (c: Choice) => void;
}) {
  return (
    <aside
      aria-labelledby="chat-h"
      className="flex max-w-full min-w-0 grow basis-90 flex-col rounded-xl border bg-card"
    >
      <div className="flex flex-col gap-1 border-b border-divider px-4.5 py-4">
        <h2 id="chat-h" className="text-lg font-bold">
          Ask the advisor
        </h2>
        <p className="text-meta leading-[1.4] text-muted-foreground">
          Answers use live game data (players, fixtures, availability), not the model’s memory of football.
        </p>
      </div>

      <div className="flex flex-col gap-3.5 px-4.5 py-4">
        <div role="log" aria-label="Conversation" className="flex flex-col gap-3.5">
          {messages.map((m, i) =>
            m.who === "user" ? (
              <p key={i} className="max-w-[88%] self-end rounded-xl rounded-br-[4px] bg-ink px-3.5 py-2.5 text-sm text-white">
                <span className="sr-only">You: </span>
                {m.text}
              </p>
            ) : (
              <div key={i} className="flex max-w-[92%] flex-col gap-1.5 self-start">
                <p className="rounded-xl rounded-bl-[4px] bg-bubble-agent px-3.5 py-2.5 text-sm leading-normal">
                  <span className="sr-only">Advisor: </span>
                  {m.text}
                </p>
                {m.sources?.length ? (
                  <p className="flex flex-wrap gap-1">
                    <span className="sr-only">Sources: </span>
                    {m.sources.map((s) => (
                      <Badge key={s} variant="info" className="px-1.75 py-0.5 text-2xs font-normal">
                        {s}
                      </Badge>
                    ))}
                  </p>
                ) : null}
              </div>
            ),
          )}
        </div>

        {showChoices ? (
          <div className="flex flex-col gap-2.5 rounded-xl border border-info-border bg-info-surface px-3.5 py-3">
            <p className="text-xs font-semibold tracking-label text-info-fg uppercase">The advisor needs your input</p>
            <p className="text-sm leading-normal">{CHOICES.question}</p>
            <div className="flex flex-wrap gap-2">
              {CHOICES.players.map((c) => (
                <Button key={c.label} variant="info-outline" className="px-3.5" onClick={() => onChoose(c)}>
                  {c.label}
                </Button>
              ))}
            </div>
          </div>
        ) : null}
      </div>

      <form
        className="mt-auto flex flex-col gap-2 border-t border-divider px-4.5 py-3.5"
        onSubmit={(e) => {
          e.preventDefault();
          onSend();
        }}
      >
        <Label htmlFor="chat-input" className="text-meta text-ink-2">
          Your question
        </Label>
        <div className="flex gap-2">
          <Input
            ref={inputRef}
            id="chat-input"
            value={draft}
            onChange={(e) => onDraft(e.target.value)}
            placeholder="e.g. Should I take a -4 for a second transfer?"
          />
          <Button type="submit" className="px-4.5">
            Send
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          Your questions are sent to the AI model to answer. Chat history is saved on this device only.
        </p>
      </form>
    </aside>
  );
}
