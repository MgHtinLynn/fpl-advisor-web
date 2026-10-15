"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { AiConnection } from "@/lib/contracts";
import { AiKeyError, firstWorkingModel, listModels, orderModels } from "@/lib/llm/client";
import { clearAiConnection, saveAiConnection } from "@/lib/llm/connection";

const KEYS_URL = "https://aistudio.google.com/apikey";
const SELECT =
  "min-h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-50";
const LINK = "inline-flex min-h-11 items-center self-start text-sm font-semibold text-info underline underline-offset-2";
const failure = (err: unknown) =>
  err instanceof AiKeyError ? "That key was rejected" : "Gemini is busy or unreachable right now, try again in a minute";
const STORAGE_FAILED = "Couldn't update this browser's storage, try again";

function AiStudioLink({ children }: { children: string }) {
  return (
    <a href={KEYS_URL} target="_blank" rel="noreferrer" className={LINK}>
      {children}
      <span className="sr-only"> (opens in a new tab)</span>
    </a>
  );
}

/** "Use your Gemini key" (PLAN §5): the key is tested, then kept only in this browser. */
export function ConnectAiPanel({
  connection,
  onChange,
}: {
  connection: AiConnection | null;
  onChange: (c: AiConnection | null) => void;
}) {
  const [key, setKey] = useState("");
  const [models, setModels] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const statusRef = useRef<HTMLParagraphElement>(null);
  const connectedKey = connection?.key;

  // The model list is fetched only once a key is connected (Test and save already fills it).
  useEffect(() => {
    if (!connectedKey || models) return;
    let live = true;
    listModels(connectedKey).then(
      (ids) => live && setModels(orderModels(ids)),
      (err) => live && setError(failure(err)),
    );
    return () => {
      live = false;
    };
  }, [connectedKey, models]);

  async function connect(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    const k = key.trim();
    let ids: string[];
    let model: string;
    try {
      // A listed model can still be retired for new keys or overloaded, so save the first one that answers.
      ids = orderModels(await listModels(k));
      model = await firstWorkingModel(k, ids);
    } catch (err) {
      setBusy(false);
      return setError(failure(err));
    }
    const next: AiConnection = { provider: "gemini", key: k, model };
    try {
      await saveAiConnection(next);
    } catch {
      setBusy(false);
      return setError(STORAGE_FAILED);
    }
    flushSync(() => {
      setBusy(false);
      setModels(ids);
      setKey("");
      onChange(next);
    });
    statusRef.current?.focus(); // the form and its button are gone
  }

  async function pickModel(c: AiConnection, model: string) {
    const next = { ...c, model };
    try {
      await saveAiConnection(next);
      onChange(next);
    } catch {
      setError(STORAGE_FAILED);
    }
  }

  async function disconnect() {
    try {
      await clearAiConnection();
    } catch {
      return setError(STORAGE_FAILED);
    }
    flushSync(() => {
      setModels(null);
      setError(null);
      onChange(null);
    });
    statusRef.current?.focus(); // the Disconnect button is gone
  }

  const options = connection && (models?.includes(connection.model) ? models : [connection.model, ...(models ?? [])]);

  return (
    <section aria-labelledby="ai-h" className="flex flex-col gap-3.5 rounded-xl border bg-card p-5">
      <div className="flex flex-col gap-1">
        <h2 id="ai-h" className="text-lg font-bold">
          Use your Gemini key
        </h2>
        <p ref={statusRef} role="status" tabIndex={-1} className="text-meta leading-[1.4] text-muted-foreground">
          {connection
            ? "Connected. Gemini ranks and explains your suggestions."
            : "Without a key, suggestions are ranked by rules. Connect your own key for ranked explanations."}
        </p>
      </div>

      {connection ? (
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="flex grow basis-50 flex-col gap-1.5">
              <Label htmlFor="ai-model" className="text-meta text-ink-2">
                Model
              </Label>
              <select
                id="ai-model"
                value={connection.model}
                onChange={(e) => pickModel(connection, e.target.value)}
                className={SELECT}
              >
                {options?.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))}
              </select>
            </div>
            <Button variant="outline" onClick={disconnect}>
              Disconnect
            </Button>
          </div>
          <AiStudioLink>Revoke the key in Google AI Studio</AiStudioLink>
        </div>
      ) : (
        <form onSubmit={connect} className="flex flex-col gap-2">
          <Label htmlFor="ai-key">Your Gemini API key</Label>
          <div className="flex flex-wrap gap-2">
            <Input
              id="ai-key"
              type="password"
              autoComplete="off"
              spellCheck={false}
              required
              value={key}
              onChange={(e) => {
                setKey(e.target.value);
                setError(null);
              }}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? "ai-error" : undefined}
              className="grow basis-62.5 font-mono"
            />
            <Button type="submit" disabled={busy}>
              {busy ? "Testing…" : "Test and save"}
            </Button>
          </div>
          <AiStudioLink>Get a free key at Google AI Studio</AiStudioLink>
        </form>
      )}

      {error ? (
        <p id="ai-error" role="alert" className="text-meta font-semibold text-destructive">
          {error}
        </p>
      ) : null}

      <p className="text-xs leading-normal text-muted-foreground">
        {
          "Your key stays in this browser. Rankings are sent from your browser to Google under your account's terms; Google's free tier may use them to improve its products. Our server never sees your key or prompts."
        }
      </p>
    </section>
  );
}
