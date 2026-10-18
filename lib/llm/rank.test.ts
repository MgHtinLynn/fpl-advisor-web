import { afterEach, describe, expect, it, vi } from "vitest";
import { similarCases } from "../advisor/episodes";
import { compileProfile } from "../advisor/profile";
import type {
  AiConnection,
  CaptainSuggestion,
  ChipSuggestion,
  Goal,
  ManagerState,
  Option,
  SuggestResponse,
  TransferSuggestion,
} from "../contracts";
import { AiKeyError, FALLBACK_MODEL, firstWorkingModel, GEMINI_BASE, listModels, orderModels } from "./client";
import { rankWithLlm, ruleOnly } from "./rank";

const conn: AiConnection = { provider: "gemini", key: "test-key-not-real", model: "gemini-2.5-flash" };
const opt = (name: string): Option => ({ name, meta: "ARS · Midfielder · £7.0m" });
const card = (id: string, factIds: string[]) => ({
  id,
  kind: "Transfer",
  ask: id,
  confidence: { label: "Medium", value: 0.6 },
  evidence: factIds.map((factId) => ({ src: "Fixtures", text: `about ${factId}`, meta: "Knowledge graph", factId })),
});
const money = { gain: "+2.0", gainLabel: "estimated points over next 3 GWs", bankAfter: 1, ftAfter: 0, hit: 0 };
// "t:<out>><in>": the move sells player <out> and buys <in>.
const transfer = (id: string, factIds: string[]): TransferSuggestion => ({
  ...card(id, factIds),
  ...money,
  type: "transfer",
  sell: opt("A. Out"),
  buy: opt("B. In"),
  move: { label: id, outId: Number(id.slice(2).split(">")[0]), inId: Number(id.split(">")[1]) },
});
const captain = (id: string): CaptainSuggestion => ({
  ...card(id, ["pl:1"]),
  captain: opt("C. Cap"),
  vice: opt("D. Vice"),
  points: "6.1",
  pointsLabel: "expected points",
});
const chip: ChipSuggestion = { ...card("chip:bboost:hold", []), hold: opt("Hold"), play: opt("Play"), note: "" };

const resp: SuggestResponse = {
  gw: 7,
  createdAt: "2026-10-16T00:00:00Z",
  facts: ["fx:1", "pl:1", "pl:2", "gw:7"].map((id) => ({ id, src: "KG", text: `fact ${id}`, meta: "kg" })),
  cards: {
    transfers: [
      transfer("t:1>2", ["fx:1", "pl:1", "pl:1"]), // two lines cite pl:1, like "Exp. points" and "Sample size"
      transfer("t:3>4", ["pl:2"]),
      transfer("t:5>6", []),
      transfer("t:1>7", []), // sells the same player as t:1>2
      { ...card("roll", []), ...money, type: "roll", roll: opt("Save the transfer") },
    ],
    captains: [captain("c:1"), captain("c:2")],
    chips: [chip],
  },
  cases: [],
  profile: null,
};

const state: ManagerState = {
  gw: 7,
  deadline: "2026-10-17T10:00:00Z",
  gws: [7, 8, 9, 10, 11],
  bank: 1.5,
  freeTransfers: 2,
  squadValue: 101.2,
  chipsLeft: ["bboost"],
  squad: [
    {
      ...opt("E. Player"),
      id: 401,
      teamId: 14, // the club's id; must not reach the LLM either (the test greps for the key)
      club: "MUN",
      pos: "MID",
      price: 7,
      status: "fit",
      slot: 1,
      purchase: 6.8,
      sell: 6.9,
      epNext: 5.1,
      minutes: 540,
      chance: null,
      fixtures: [],
      factIds: [],
    },
  ],
  // The overall rank leads back to the team through FPL's public league tables, so it must never be sent.
  past: [
    { gw: 4, points: 50, overallRank: 101_234, bank: 0.5, transfers: [], hit: 0, captainId: null, captain: null, chip: null },
    { gw: 5, points: 44, overallRank: 112_345, bank: 1, transfers: [], hit: 0, captainId: null, captain: null, chip: null },
    { gw: 6, points: 61, overallRank: 123_456, bank: 1.5, transfers: [], hit: 0, captainId: 401, captain: "Haaland", chip: null },
  ],
  pendingApplied: 0,
};
// Real memory from that record, so the no-team-id / no-rank checks below also cover what the cases and profile carry.
resp.cases = similarCases(state.past, state);
resp.profile = compileProfile(state.past, []);

const valid = {
  transfers: [
    { id: "roll", why: "Two free transfers next week.", factIds: ["gw:7"] },
    { id: "t:1>2", why: "Better fixtures.", factIds: ["pl:1"] },
    { id: "t:3>4", why: "In form.", factIds: [] },
  ],
  captain: { id: "c:2", why: "Home game.", factIds: ["pl:1"] },
  chip: { id: "chip:bboost:hold", why: "Bench is weak.", factIds: [] },
};

const answer = (content: unknown, status = 200) => {
  const fetch = vi.fn<typeof globalThis.fetch>(
    async () =>
      new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(content) } }] }), { status }),
  );
  vi.stubGlobal("fetch", fetch);
  return fetch;
};

afterEach(() => vi.unstubAllGlobals());

describe("rankWithLlm", () => {
  it("applies a valid answer: AI order, ranks 1..3, why, cited facts first", async () => {
    const fetch = answer(valid);
    const r = await rankWithLlm(resp, state, conn, "rank");

    expect(r).toMatchObject({ mode: "llm", llmCheckFailed: false, model: "gemini-2.5-flash" });
    expect(r.error).toBeUndefined();
    expect(r.transfers.map((t) => [t.id, t.rank, t.why])).toEqual([
      ["roll", 1, "Two free transfers next week."],
      ["t:1>2", 2, "Better fixtures."],
      ["t:3>4", 3, "In form."],
    ]);
    expect(r.transfers[0].evidence.map((e) => e.factId)).toEqual(["gw:7"]); // added from facts
    expect(r.transfers[1].evidence.map((e) => e.factId)).toEqual(["pl:1", "pl:1", "fx:1"]); // cited ones moved up, none dropped
    expect(r.captain.id).toBe("c:2");

    const [url, init] = fetch.mock.calls[0];
    expect(url).toBe(`${GEMINI_BASE}/chat/completions`);
    expect(new Headers(init?.headers).get("Authorization")).toBe(`Bearer ${conn.key}`);
    const body = JSON.parse(String(init?.body));
    expect(body.model).toBe("gemini-2.5-flash");
    expect(body.response_format).toMatchObject({ type: "json_schema", json_schema: { name: "fpl_ranking", strict: true } });
  });

  it("always sends the roll, and rejects unsent cards, duplicate buys and a Triple Captain on another captain", async () => {
    // 11 transfers (t:1>50, t:3>51, t:5>52, t:7>50, ...), then the roll at index 11: only the top 10 + roll are sent.
    const ts = Array.from({ length: 11 }, (_, i) => transfer(`t:${2 * i + 1}>${50 + (i % 3)}`, []));
    const tc: ChipSuggestion = { ...card("chip:3xc:play", []), hold: opt("Hold"), play: opt("Play"), note: "" };
    const big: SuggestResponse = {
      ...resp,
      cards: { ...resp.cards, transfers: [...ts, { ...card("roll", []), ...money, type: "roll", roll: opt("Save") }], chips: [tc] },
    };
    const pick = (ids: string[], cap = "c:1") => ({
      transfers: ids.map((id) => ({ id, why: "ok", factIds: [] })),
      captain: { id: cap, why: "ok", factIds: [] },
      chip: { id: "chip:3xc:play", why: "ok", factIds: [] },
    });
    const fetch = answer(pick(["roll", "t:1>50", "t:3>51"]));
    expect(await rankWithLlm(big, state, conn)).toMatchObject({ mode: "llm" });
    expect(JSON.parse(JSON.parse(String(fetch.mock.calls[0][1]?.body)).messages[1].content).candidates.transfers.map((t: { id: string }) => t.id)).toContain("roll");
    // t:21>51 is a real card (index 10) with distinct moves, so only the top-10 cut rejects it.
    for (const bad of [pick(["t:21>51", "t:1>50", "t:5>52"]), pick(["t:1>50", "t:7>50", "t:3>51"]), pick(["roll", "t:1>50", "t:3>51"], "c:2")]) {
      answer(bad);
      expect(await rankWithLlm(big, state, conn)).toMatchObject({ mode: "rule-only", llmCheckFailed: true });
    }
  });

  it.each([
    ["unknown candidate id", { ...valid, captain: { ...valid.captain, id: "c:999" } }],
    ["a transfer id as captain", { ...valid, captain: { ...valid.captain, id: "t:1>2" } }],
    ["unknown factId", { ...valid, chip: { ...valid.chip, factIds: ["nf:404"] } }],
    ["duplicate transfer ids", { ...valid, transfers: [valid.transfers[0], valid.transfers[0], valid.transfers[1]] }],
    ["two transfers selling the same player", { ...valid, transfers: [{ ...valid.transfers[0], id: "t:1>7" }, ...valid.transfers.slice(1)] }],
    ["empty why", { ...valid, captain: { ...valid.captain, why: "  " } }],
    ["a plain-text answer", "Sure! Here is my ranking"],
    ["no chip pick while a chip card exists", { transfers: valid.transfers, captain: valid.captain }],
    ["a chip id that is not a candidate", { ...valid, chip: { ...valid.chip, id: "chip:wildcard:play" } }],
    ["2 transfers when 3 were asked for", { ...valid, transfers: valid.transfers.slice(0, 2) }],
  ])("falls back to rule-only on %s", async (_, bad) => {
    answer(bad);
    const r = await rankWithLlm(resp, state, conn);
    expect(r).toMatchObject({ mode: "rule-only", llmCheckFailed: true });
    expect(r.error).toBeUndefined();
    expect(r.transfers.map((t) => [t.id, t.rank, t.why])).toEqual([
      ["t:1>2", 1, undefined],
      ["t:3>4", 2, undefined],
      ["t:5>6", 3, undefined],
    ]);
    expect([r.captain.id, r.chip?.id]).toEqual(["c:1", "chip:bboost:hold"]);
  });

  it("accepts transfers that sell different players, and a shared sell when the rule top 3 has one too", async () => {
    const distinct = { ...valid, transfers: [{ ...valid.transfers[0], id: "t:1>7" }, valid.transfers[0], valid.transfers[2]] };
    answer(distinct);
    expect((await rankWithLlm(resp, state, conn)).transfers.map((t) => t.id)).toEqual(["t:1>7", "roll", "t:3>4"]);
    const shared = { ...valid, transfers: [{ ...valid.transfers[0], id: "t:1>7" }, ...valid.transfers.slice(1)] };
    const [a, b, c, d] = resp.cards.transfers;
    answer(shared);
    const r = await rankWithLlm({ ...resp, cards: { ...resp.cards, transfers: [a, d, b, c] } }, state, conn);
    expect(r).toMatchObject({ mode: "llm", llmCheckFailed: false });
  });

  it.each([
    ["no choices (e.g. a safety block)", { choices: [] }],
    ["a null content", { choices: [{ message: { content: null } }] }],
  ])("counts an answer with %s as a failed check, not an error", async (_, body) => {
    vi.stubGlobal("fetch", async () => Response.json(body));
    const r = await rankWithLlm(resp, state, conn);
    expect(r).toMatchObject({ mode: "rule-only", llmCheckFailed: true });
    expect(r.error).toBeUndefined();
  });

  it("cites a repeated fact id once, and trims the why", async () => {
    const t = { id: "t:1>2", why: "Better fixtures.", factIds: ["pl:1", "pl:1"] };
    answer({ ...valid, transfers: [valid.transfers[0], t, valid.transfers[2]], captain: { ...valid.captain, why: "  Home game.  " } });
    const r = await rankWithLlm(resp, state, conn);
    expect(r.transfers[1].evidence.map((e) => e.factId)).toEqual(["pl:1", "pl:1", "fx:1"]); // the card's own two lines, not four
    expect(r.captain.why).toBe("Home game.");
  });

  it("asks for as many transfers as there are cards when there are fewer than 3", async () => {
    const two: SuggestResponse = { ...resp, cards: { ...resp.cards, transfers: [resp.cards.transfers[0], resp.cards.transfers[4]] } };
    const fetch = answer({ ...valid, transfers: valid.transfers.slice(0, 2) }); // roll, t:1>2
    const r = await rankWithLlm(two, state, conn);
    expect(r.mode).toBe("llm");
    expect(r.transfers.map((t) => [t.id, t.rank])).toEqual([["roll", 1], ["t:1>2", 2]]);
    const body = JSON.parse(String(fetch.mock.calls[0][1]?.body));
    expect(body.response_format.json_schema.schema.properties.transfers).toMatchObject({ minItems: 2, maxItems: 2 });
    expect(body.messages[0].content).toContain("transfers: exactly 2 distinct ids");
    expect(ruleOnly(two).transfers.map((t) => t.id)).toEqual(["t:1>2", "roll"]);
  });

  it("asks for no chip when none is left, and ranks without one", async () => {
    const fetch = answer({ transfers: valid.transfers, captain: valid.captain });
    const r = await rankWithLlm({ ...resp, cards: { ...resp.cards, chips: [] } }, state, conn);
    expect(r).toMatchObject({ mode: "llm", llmCheckFailed: false, chip: null });
    const schema = JSON.parse(String(fetch.mock.calls[0][1]?.body)).response_format.json_schema.schema;
    expect(Object.keys(schema.properties)).toEqual(["transfers", "captain"]);
  });

  it("falls back on 429 with the limit message, not a check failure, and no retry", async () => {
    const fetch = answer({}, 429);
    const r = await rankWithLlm(resp, state, conn);
    expect(r).toMatchObject({ mode: "rule-only", llmCheckFailed: false, error: "Gemini's free limit reached, try later" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each([401, 403])("reads a %i as a rejected key, with no retry", async (status) => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("", { status }));
    vi.stubGlobal("fetch", fetch);
    const r = await rankWithLlm(resp, state, conn);
    expect(r).toMatchObject({ mode: "rule-only", llmCheckFailed: false, error: "Your Gemini key was rejected" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("reads Gemini's 400 'Please pass a valid API key' as a rejected key", async () => {
    vi.stubGlobal("fetch", async () => new Response('[{"error":{"message":"Please pass a valid API key"}}]', { status: 400 }));
    expect((await rankWithLlm(resp, state, conn)).error).toBe("Your Gemini key was rejected");
  });

  it("retries once on the lite model when the chosen model is overloaded (503)", async () => {
    const ok = new Response(JSON.stringify({ choices: [{ message: { content: JSON.stringify(valid) } }] }));
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockResolvedValueOnce(ok);
    vi.stubGlobal("fetch", fetch);
    const r = await rankWithLlm(resp, state, conn);
    expect(r).toMatchObject({ mode: "llm", llmCheckFailed: false, model: FALLBACK_MODEL });
    expect(JSON.parse(String(fetch.mock.calls[1][1]?.body)).model).toBe(FALLBACK_MODEL);
  });

  it("does not retry a call aborted because the run was superseded or the AI disconnected", async () => {
    const ac = new AbortController();
    const fetch = vi.fn<typeof globalThis.fetch>(async () => {
      ac.abort();
      return new Response("busy", { status: 503 });
    });
    vi.stubGlobal("fetch", fetch);
    expect(await rankWithLlm(resp, state, conn, undefined, ac.signal)).toMatchObject({ mode: "rule-only" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("falls back to rules when the lite model is overloaded too", async () => {
    vi.stubGlobal("fetch", async () => new Response("busy", { status: 503 }));
    const r = await rankWithLlm(resp, state, conn);
    expect(r).toMatchObject({ mode: "rule-only", llmCheckFailed: false, error: "Gemini is unavailable" });
  });

  it.each([
    ["a network failure", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["a retired model (404)", async () => new Response("no longer available to new users", { status: 404 })],
  ])("retries %s once on the lite model", async (_, impl) => {
    const fetch = vi.fn<typeof globalThis.fetch>(impl);
    vi.stubGlobal("fetch", fetch);
    expect(await rankWithLlm(resp, state, conn)).toMatchObject({ mode: "rule-only", error: "Gemini is unavailable" });
    expect(fetch.mock.calls.map(([, init]) => JSON.parse(String(init?.body)).model)).toEqual(["gemini-2.5-flash", FALLBACK_MODEL]);
  });

  it("does not retry when the chosen model is the lite model already", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response("busy", { status: 503 }));
    vi.stubGlobal("fetch", fetch);
    const r = await rankWithLlm(resp, state, { ...conn, model: "gemini-3.1-flash-lite" });
    expect(r).toMatchObject({ mode: "rule-only", error: "Gemini is unavailable" });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("shows the limit message when the retry hits a 429", async () => {
    vi.stubGlobal("fetch", vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("busy", { status: 503 }))
      .mockResolvedValueOnce(new Response("", { status: 429 })));
    const r = await rankWithLlm(resp, state, conn);
    expect(r).toMatchObject({ mode: "rule-only", llmCheckFailed: false, error: "Gemini's free limit reached, try later" });
    expect(r.model).toBeUndefined();
  });

  it("sends exactly the allowed fields: public FPL data and the formatted candidates", async () => {
    const fetch = answer(valid);
    await rankWithLlm(resp, state, conn);
    const body = String(fetch.mock.calls[0][1]?.body);
    const p = JSON.parse(JSON.parse(body).messages[1].content);
    const meta = "(ARS · Midfielder · £7.0m)";
    const gain = "+2.0 (estimated points over next 3 GWs)";
    expect(Object.keys(p)).toEqual(["goal", "gameweek", "bank", "freeTransfers", "chipsLeft", "squad", "candidates", "facts", "pastCases", "profile"]);
    expect(p.squad).toEqual([{ name: "E. Player", pos: "MID", club: "MUN", sell: 6.9, epNext: 5.1, status: "fit", chance: null }]);
    expect(p.facts[0]).toEqual({ id: "fx:1", text: "fact fx:1" });
    expect(p.candidates.transfers[0]).toEqual({
      id: "t:1>2", confidence: 0.6, factIds: ["fx:1", "pl:1", "pl:1"], sell: `A. Out ${meta}`, buy: `B. In ${meta}`, gain, hit: 0, bankAfter: 1, ftNextGw: 0,
    });
    expect(p.candidates.transfers[4]).toEqual({
      id: "roll", confidence: 0.6, factIds: [], roll: `Save the transfer ${meta}`, gain, hit: 0, bankAfter: 1, ftNextGw: 0,
    });
    expect(p.candidates.captains[0]).toEqual({
      id: "c:1", confidence: 0.6, factIds: ["pl:1"], captain: `C. Cap ${meta}`, vice: `D. Vice ${meta}`, points: "6.1 (expected points)",
    });
    expect(p.candidates.chips).toEqual([{ id: "chip:bboost:hold", confidence: 0.6, factIds: [], hold: `Hold ${meta}`, play: `Play ${meta}`, note: "" }]);
    // past[].captain, the deadline, squad value and purchase price stay out.
    for (const leak of ["Haaland", "2026-10-17T10:00:00Z", "101.2", "6.8"]) expect(body).not.toContain(leak);
  });

  it("sends at most 5 captain candidates", async () => {
    const fetch = answer(valid);
    const six = Array.from({ length: 6 }, (_, i) => captain(`c:${i + 1}`));
    await rankWithLlm({ ...resp, cards: { ...resp.cards, captains: six } }, state, conn);
    const p = JSON.parse(JSON.parse(String(fetch.mock.calls[0][1]?.body)).messages[1].content);
    expect(p.candidates.captains.map((c: { id: string }) => c.id)).toEqual(["c:1", "c:2", "c:3", "c:4", "c:5"]);
  });

  it("passes the goal (null when unset), and mentions Triple Captain only when there is a chip card", async () => {
    const sentFor = async (r: SuggestResponse, goal?: Goal) => {
      const fetch = answer(valid);
      await rankWithLlm(r, state, conn, goal);
      const [system, user] = JSON.parse(String(fetch.mock.calls[0][1]?.body)).messages;
      return { system: system.content as string, goal: JSON.parse(user.content).goal };
    };
    expect(await sentFor(resp, "rival")).toMatchObject({ goal: "rival", system: expect.stringContaining("chip:3xc:play") });
    const none = await sentFor({ ...resp, cards: { ...resp.cards, chips: [] } });
    expect(none.goal).toBeNull();
    expect(none.system).not.toContain("chip:3xc:play");
  });

  it("sends no team id (or the key) in the payload", async () => {
    const fetch = answer(valid);
    await rankWithLlm(resp, state, conn);
    const body = String(fetch.mock.calls[0][1]?.body);
    expect(body).toContain('\\"ftNextGw\\"'); // next gameweek's free transfers, named as such
    expect(body).toContain("E. Player");
    expect(body).not.toContain("teamId");
    expect(body).not.toContain(conn.key);
    expect(body).not.toMatch(/overallRank|123456|101234|112345/);
    expect(body).toMatch(/rank (rising|falling|flat)/); // the cases went out, as a direction only
  });
});

describe("ruleOnly", () => {
  it("adds no error key on the no-key path and no chip when none is left, and passes an error through", () => {
    const r = ruleOnly({ ...resp, cards: { ...resp.cards, chips: [] } });
    expect("error" in r).toBe(false);
    expect(r).toMatchObject({ mode: "rule-only", llmCheckFailed: false, chip: null });
    expect(ruleOnly(resp, false, "x")).toMatchObject({ llmCheckFailed: false, error: "x" });
  });
});

describe("listModels", () => {
  it("keeps chat-capable Flash models without the models/ prefix", async () => {
    const ids = ["gemini-2.5-flash", "gemini-2.5-pro", "gemini-2.5-flash-preview-tts", "gemini-2.5-flash-image",
      "gemini-live-2.5-flash-preview", "gemini-2.5-flash-native-audio-latest", "gemini-embedding-001", "gemini-2.5-flash-lite"];
    vi.stubGlobal("fetch", async () => Response.json({ data: ids.map((id) => ({ id: `models/${id}` })) }));
    expect(await listModels(conn.key)).toEqual(["gemini-2.5-flash", "gemini-2.5-flash-lite"]);
  });
});

describe("model choice", () => {
  it("orders preferred models first", () => {
    expect(orderModels(["gemini-2.5-flash", "gemini-flash-lite-latest", "gemini-3.5-flash"])).toEqual([
      "gemini-3.5-flash",
      "gemini-flash-lite-latest",
      "gemini-2.5-flash",
    ]);
  });

  it("skips a retired (404) model and saves the first that answers", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response("no longer available to new users", { status: 404 }))
      .mockResolvedValueOnce(Response.json({ choices: [{ message: { content: "ok" } }] }));
    vi.stubGlobal("fetch", fetch);
    expect(await firstWorkingModel(conn.key, ["gemini-3.5-flash", "gemini-3.1-flash-lite"])).toBe("gemini-3.1-flash-lite");
  });

  it("stops at a rejected key", async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('[{"error":{"message":"Please pass a valid API key"}}]', { status: 400 }));
    vi.stubGlobal("fetch", fetch);
    await expect(firstWorkingModel(conn.key, ["gemini-3.5-flash", "gemini-3.1-flash-lite"])).rejects.toBeInstanceOf(AiKeyError);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
