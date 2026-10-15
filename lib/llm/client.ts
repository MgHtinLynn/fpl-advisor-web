// The user's own Gemini key, called straight from the browser (PLAN §2). No secrets in code; the key is never logged.
import type { AiConnection } from "../contracts";

export const GEMINI_BASE = "https://generativelanguage.googleapis.com/v1beta/openai";

/** Flash models that answered a strict-JSON ranking call on 16 Oct 2026, best first. Listed models can still be
 *  retired for new keys (gemini-2.5-flash → 404) or overloaded (3.6–3.8 → 503), so "Test and save" checks them.
 *  ponytail: hand-picked; update when Google retires these. */
export const PREFERRED_MODELS = ["gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3-flash-preview"];
/** Tried once when the chosen model is overloaded or too slow (fast, and answered in 3 s in the 16 Oct test). */
export const FALLBACK_MODEL = "gemini-3.1-flash-lite";

/** Preferred models first (in order), then the rest as listed. */
export const orderModels = (ids: string[]) => [
  ...PREFERRED_MODELS.filter((m) => ids.includes(m)),
  ...ids.filter((m) => !PREFERRED_MODELS.includes(m)),
];

export class AiKeyError extends Error {}
export class AiLimitError extends Error {}
export class AiUnavailableError extends Error {}

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

async function call(
  key: string,
  path: string,
  init: RequestInit = {},
  signal?: AbortSignal,
  timeoutMs = 45_000,
): Promise<unknown> {
  const timeout = AbortSignal.timeout(timeoutMs);
  let res: Response;
  try {
    res = await fetch(`${GEMINI_BASE}${path}`, {
      ...init,
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
  } catch (cause) {
    throw new AiUnavailableError("Gemini could not be reached", { cause });
  }
  if (res.status === 429) throw new AiLimitError("Gemini rate limit");
  // Gemini answers a wrong or expired key with 400 "Please pass a valid API key" (checked 16 Oct), not 401.
  if (res.status === 401 || res.status === 403 || (res.status === 400 && /api key/i.test(await res.text())))
    throw new AiKeyError("Gemini rejected the key");
  if (!res.ok) throw new AiUnavailableError(`Gemini returned ${res.status}`);
  return res.json().catch((cause) => {
    throw new AiUnavailableError("Gemini sent invalid JSON", { cause });
  });
}

/** One non-streaming chat call; returns the first choice's text ("" when missing, so the caller's check fails). */
export async function chatCompletion({
  conn,
  messages,
  responseFormat,
  maxTokens,
  signal,
  timeoutMs,
}: {
  conn: AiConnection;
  messages: ChatMessage[];
  responseFormat?: object;
  maxTokens?: number;
  signal?: AbortSignal;
  timeoutMs?: number;
}): Promise<string> {
  const body = JSON.stringify({ model: conn.model, messages, response_format: responseFormat, max_tokens: maxTokens });
  const data = (await call(conn.key, "/chat/completions", { method: "POST", body }, signal, timeoutMs)) as {
    choices?: { message?: { content?: string | null } }[];
  };
  return data.choices?.[0]?.message?.content ?? "";
}

/** Chat-capable Flash model ids for this key, without the "models/" prefix. */
export async function listModels(key: string): Promise<string[]> {
  const data = (await call(key, "/models", {}, undefined, 15_000)) as { data?: { id: string }[] };
  return (data.data ?? [])
    .map((m) => String(m.id).replace(/^models\//, ""))
    .filter((id) => id.includes("flash") && !/tts|image|embedding|live|audio/.test(id));
}

/** The first model (preferred order, at most 4 tries) that answers a one-word call. A rejected key throws
 *  AiKeyError; a listed-but-retired (404) or overloaded (503) model is skipped. */
export async function firstWorkingModel(key: string, ids: string[]): Promise<string> {
  for (const model of orderModels(ids).slice(0, 4)) {
    try {
      await chatCompletion({
        conn: { provider: "gemini", key, model },
        messages: [{ role: "user", content: "Reply with the single word: ok" }],
        maxTokens: 5,
        timeoutMs: 15_000,
      });
      return model;
    } catch (err) {
      if (err instanceof AiKeyError) throw err;
    }
  }
  throw new AiUnavailableError("No Gemini Flash model answered");
}
