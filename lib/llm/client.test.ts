import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiConnection } from "../contracts";
import {
  aiErrorText,
  AiKeyError,
  AiLimitError,
  AiUnavailableError,
  chatCompletion,
  firstWorkingModel,
  GEMINI_BASE,
  listModels,
  modelOptions,
  testKey,
  type ChatMessage,
} from "./client";

const KEY = "test-key-not-real";
const conn: AiConnection = { provider: "gemini", key: KEY, model: "gemini-3.5-flash" };
const messages: ChatMessage[] = [{ role: "user", content: "Reply with the single word: ok" }];
const ok = () => Response.json({ choices: [{ message: { content: "ok" } }] });
const reply = (body: string, status: number) => async () => new Response(body, { status });
// A Gemini key whose /models lists these ids (with Google's "models/" prefix) and whose chat calls get `chat`.
const gemini = (ids: string[], chat: () => Promise<Response>) =>
  vi.fn<typeof globalThis.fetch>(async (url) =>
    String(url).endsWith("/models") ? Response.json({ data: ids.map((id) => ({ id: `models/${id}` })) }) : chat(),
  );
const modelsTried = (fetch: ReturnType<typeof gemini>) =>
  fetch.mock.calls.filter(([url]) => String(url).endsWith("/chat/completions")).map(([, init]) => JSON.parse(String(init?.body)).model);

afterEach(() => vi.unstubAllGlobals());

describe("chatCompletion", () => {
  it.each([
    ["401", reply("", 401), AiKeyError, "Gemini rejected the key"],
    ["403", reply("", 403), AiKeyError, "Gemini rejected the key"],
    ["a 400 that is not about the key", reply("Invalid JSON schema", 400), AiUnavailableError, "Gemini returned 400"],
    ["429", reply("", 429), AiLimitError, "Gemini rate limit"],
    ["500", reply("", 500), AiUnavailableError, "Gemini returned 500"],
    ["a 200 that is not JSON", reply("not json", 200), AiUnavailableError, "Gemini sent invalid JSON"],
    ["a network failure", () => Promise.reject(new TypeError("Failed to fetch")), AiUnavailableError, "Gemini could not be reached"],
  ])("turns %s into its error type with a fixed message, never the key", async (_, impl, type, message) => {
    vi.stubGlobal("fetch", impl);
    const err = await chatCompletion({ conn, messages }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(type);
    expect((err as Error).message).toBe(message);
  });

  it("sends only the fields it was given, and returns '' when the answer has no text", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ choices: [{ message: { content: null } }] }));
    vi.stubGlobal("fetch", fetch);
    expect(await chatCompletion({ conn, messages })).toBe("");
    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${GEMINI_BASE}/chat/completions`);
    expect(JSON.parse(String(init?.body))).toEqual({ model: "gemini-3.5-flash", messages });
    expect(new Headers(init?.headers).get("Content-Type")).toBe("application/json");
  });

  it("gives up as unavailable when the caller already aborted, or the answer is too slow", async () => {
    // A model that never answers: the call only ends when its signal aborts.
    const hang = vi.fn<typeof globalThis.fetch>(
      (_, init) =>
        new Promise((_, reject) => {
          const signal = init!.signal!;
          if (signal.aborted) reject(signal.reason);
          signal.addEventListener("abort", () => reject(signal.reason));
        }),
    );
    vi.stubGlobal("fetch", hang);
    const ac = new AbortController();
    ac.abort();
    await expect(chatCompletion({ conn, messages, signal: ac.signal })).rejects.toBeInstanceOf(AiUnavailableError);
    expect(hang.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await expect(chatCompletion({ conn, messages, timeoutMs: 5 })).rejects.toBeInstanceOf(AiUnavailableError);
    // The caller's signal (rank passes one) must not replace the timeout.
    await expect(chatCompletion({ conn, messages, signal: new AbortController().signal, timeoutMs: 5 })).rejects.toBeInstanceOf(AiUnavailableError);
  });
});

describe("listModels", () => {
  it("asks /models and returns no models when the reply has no data list", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({}));
    vi.stubGlobal("fetch", fetch);
    expect(await listModels(KEY)).toEqual([]);
    expect(fetch.mock.calls[0][0]).toBe(`${GEMINI_BASE}/models`);
  });
});

describe("firstWorkingModel", () => {
  it("tries at most 4 models, preferred first, with a 5-token call, then reports that none answered", async () => {
    const ids = ["gemini-2.5-flash", "gemini-3-flash-preview", "gemini-flash-lite-latest", "gemini-3.1-flash-lite", "gemini-3.5-flash", "gemini-2.0-flash"];
    const fetch = gemini([], reply("busy", 503));
    vi.stubGlobal("fetch", fetch);
    await expect(firstWorkingModel(KEY, ids)).rejects.toThrow(new AiUnavailableError("No Gemini Flash model answered"));
    expect(modelsTried(fetch)).toEqual(["gemini-3.5-flash", "gemini-3.1-flash-lite", "gemini-flash-lite-latest", "gemini-3-flash-preview"]);
    expect(JSON.parse(String(fetch.mock.calls[0][1]?.body)).max_tokens).toBe(5);
  });

  it("moves on after a 429 (free limits are per model), and reports the limit when no model answered", async () => {
    const limited = gemini([], reply("", 429));
    vi.stubGlobal("fetch", limited);
    await expect(firstWorkingModel(KEY, ["gemini-3.5-flash", "gemini-3.1-flash-lite"])).rejects.toBeInstanceOf(AiLimitError);
    expect(modelsTried(limited)).toEqual(["gemini-3.5-flash", "gemini-3.1-flash-lite"]);

    vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(ok()));
    expect(await firstWorkingModel(KEY, ["gemini-3.5-flash", "gemini-3.1-flash-lite"])).toBe("gemini-3.1-flash-lite");

    // A 429 on any model is the limit, even when a later one answers 503.
    vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(new Response("", { status: 429 })).mockResolvedValueOnce(new Response("busy", { status: 503 })));
    await expect(firstWorkingModel(KEY, ["gemini-3.5-flash", "gemini-3.1-flash-lite"])).rejects.toBeInstanceOf(AiLimitError);
  });
});

describe("testKey", () => {
  it("trims the key, saves the first preferred model that answers and keeps the ordered list for the picker", async () => {
    const fetch = gemini(["gemini-2.5-flash", "gemini-3.5-flash"], async () => ok());
    vi.stubGlobal("fetch", fetch);
    expect(await testKey("  test-key-not-real  ")).toEqual({
      conn: { provider: "gemini", key: "test-key-not-real", model: "gemini-3.5-flash" },
      models: ["gemini-3.5-flash", "gemini-2.5-flash"],
    });
    expect(fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get("Authorization"))).toEqual([
      "Bearer test-key-not-real",
      "Bearer test-key-not-real",
    ]);
  });

  it.each([
    ["the model list", vi.fn(reply("", 429))],
    ["every model", gemini(["gemini-3.5-flash"], reply("", 429))],
  ])("shows the free-limit text when %s answers 429", async (_, fetch) => {
    vi.stubGlobal("fetch", fetch);
    expect(aiErrorText(await testKey(KEY).catch((e: unknown) => e))).toBe("Gemini's free limit reached, try later");
  });

  it("says the key has no Flash model, without trying one, when /models lists none", async () => {
    const fetch = gemini(["gemini-2.5-pro"], async () => ok());
    vi.stubGlobal("fetch", fetch);
    expect(aiErrorText(await testKey(KEY).catch((e: unknown) => e))).toBe("No Gemini Flash model is available for this key");
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});

describe("aiErrorText", () => {
  it("names the free limit and a rejected key; anything else reads as unavailable", () => {
    expect(aiErrorText(new AiLimitError())).toBe("Gemini's free limit reached, try later");
    expect(aiErrorText(new AiKeyError())).toBe("Your Gemini key was rejected");
    expect(aiErrorText(new AiUnavailableError())).toBe("Gemini is unavailable");
    expect(aiErrorText(new TypeError("x"))).toBe("Gemini is unavailable");
  });
});

describe("modelOptions", () => {
  it("lists the saved model first when the key no longer lists it, else the list as is", () => {
    expect(modelOptions("gemini-2.5-flash", ["gemini-3.5-flash"])).toEqual(["gemini-2.5-flash", "gemini-3.5-flash"]);
    expect(modelOptions("gemini-3.5-flash", ["gemini-3.1-flash-lite", "gemini-3.5-flash"])).toEqual(["gemini-3.1-flash-lite", "gemini-3.5-flash"]);
    expect(modelOptions("gemini-3.5-flash", null)).toEqual(["gemini-3.5-flash"]);
  });
});
