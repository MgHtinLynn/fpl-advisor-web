import type { Ref } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { Message, PlayerChoice } from "@/lib/contracts";

/** Chat with the user's own AI (lib/llm/chat.ts). Without a connection it is disabled, with a link to the Connect
 *  panel's key field. */
export function ChatPanel({
  messages,
  draft,
  inputRef,
  connected,
  busy,
  onDraft,
  onSend,
  onChoose,
}: {
  messages: Message[];
  draft: string;
  inputRef: Ref<HTMLInputElement>;
  connected: boolean;
  busy: boolean;
  onDraft: (text: string) => void;
  onSend: () => void;
  onChoose: (choice: PlayerChoice, asked: Message) => void;
}) {
  return (
    <aside aria-labelledby="chat-h" className="flex flex-col rounded-xl border bg-card">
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
              <p key={m.id ?? i} className="max-w-[88%] self-end rounded-xl rounded-br-[4px] bg-ink px-3.5 py-2.5 text-sm text-white">
                <span className="sr-only">You: </span>
                {m.text}
              </p>
            ) : (
              <div key={m.id ?? i} className="flex max-w-[92%] flex-col gap-1.5 self-start">
                <p className="rounded-xl rounded-bl-[4px] bg-bubble-agent px-3.5 py-2.5 text-sm leading-normal">
                  <span className="sr-only">Advisor: </span>
                  {m.text}
                </p>
                {m.choices?.length ? (
                  <div role="group" aria-label={m.text} className="flex flex-wrap gap-1.5">
                    {m.choices.map((c) => (
                      <Button
                        key={c.id}
                        variant="outline"
                        disabled={busy || !connected}
                        onClick={() => onChoose(c, m)}
                        className="min-h-9 px-3 text-meta"
                      >
                        {c.name} · {c.club} {c.pos}
                      </Button>
                    ))}
                  </div>
                ) : null}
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
        {/* Stays mounted so the change is announced. */}
        <p role="status" className="text-meta text-ink-2 empty:-mt-3.5">
          {busy ? "Checking live data…" : ""}
        </p>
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
            disabled={!connected}
            onChange={(e) => onDraft(e.target.value)}
            placeholder={connected ? "e.g. How do Haaland's next fixtures look?" : "Connect your Gemini key to chat"}
          />
          <Button type="submit" className="px-4.5" disabled={!connected || busy}>
            Send
          </Button>
        </div>
        {connected ? (
          <p className="text-xs text-muted-foreground">
            Your questions go to your own AI to answer. Chat history is saved on this device only and is not exported.
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">
            Chat uses your own AI. <a href="#ai-key">Connect your Gemini key</a> to ask questions.
          </p>
        )}
      </form>
    </aside>
  );
}
