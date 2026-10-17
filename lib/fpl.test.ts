// lib/fpl against a stubbed fetch: how each FPL answer is classified, retried and parsed. The 500 ms retry wait
// runs on fake timers.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FplBusyError, FplNotFoundError, fetchHistory, fetchPicks, fetchPriceAt, fetchTransfers } from "./fpl";

const TEAM_ID = "7654321";
// One gameweek of a manager's history; overall_rank is null until FPL ranks the week.
const ROW = { event: 1, points: 50, overall_rank: null, bank: 5, event_transfers: 0, event_transfers_cost: 0 };

/** Stubs fetch with one answer per call, in order; the last one repeats. Each answer builds a fresh Response. */
function answers(...make: (() => Response)[]) {
  const f = vi.fn<typeof fetch>(async () => (make.length > 1 ? make.shift()! : make[0])());
  vi.stubGlobal("fetch", f);
  return f;
}
const status = (code: number) => () => new Response("", { status: code });
const json = (body: unknown) => () => Response.json(body);
const html = () => new Response("<html>The game is being updated</html>", { status: 200 });
const offline = (err: Error) => () => {
  throw err;
};

/** Runs an FPL call to the end, skipping its retry wait: its value, or the error it threw. */
async function settle(call: Promise<unknown>) {
  const [out] = await Promise.all([call.catch((err: unknown) => err), vi.advanceTimersByTimeAsync(500)]);
  return out;
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout"] });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("FPL answers", () => {
  it("turns a 404 into FplNotFoundError without retrying", async () => {
    const f = answers(status(404));
    const err = await settle(fetchHistory(TEAM_ID, { left: 21 }));
    expect(err).toBeInstanceOf(FplNotFoundError);
    expect(err).toHaveProperty("message", "FPL has no such team");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("retries a 5xx once, 500 ms later, and spends one of the request's retries", async () => {
    const f = answers(status(503), json({ current: [ROW], chips: [] }));
    const retries = { left: 2 };
    const call = fetchHistory(TEAM_ID, retries);
    await vi.advanceTimersByTimeAsync(499);
    expect(f).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(await call).toEqual({ current: [ROW], chips: [] });
    expect(f).toHaveBeenCalledTimes(2);
    expect(retries.left).toBe(1);
  });

  it("gives up with FplBusyError after a second 429: exactly 2 calls", async () => {
    const f = answers(status(429));
    const err = await settle(fetchHistory(TEAM_ID, { left: 21 }));
    expect(err).toBeInstanceOf(FplBusyError);
    expect(err).toHaveProperty("message", "FPL answered 429");
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("classifies the retry's answer again: a 500 then a 404 is FplNotFoundError", async () => {
    answers(status(500), status(404));
    expect(await settle(fetchHistory(TEAM_ID, { left: 21 }))).toBeInstanceOf(FplNotFoundError);
  });

  it("does not retry once the request's retries are spent", async () => {
    const f = answers(status(502), json({ current: [ROW], chips: [] }));
    const err = await settle(fetchHistory(TEAM_ID, { left: 0 }));
    expect(err).toBeInstanceOf(FplBusyError);
    expect(err).toHaveProperty("message", "FPL answered 502");
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("turns a 200 without JSON ('The game is being updated') into FplBusyError", async () => {
    answers(html);
    const err = await settle(fetchHistory(TEAM_ID, { left: 21 }));
    expect(err).toBeInstanceOf(FplBusyError);
    expect(err).toHaveProperty("message", "FPL answered 200 without JSON");
  });

  it("turns a timeout or a network error into FplBusyError without retrying", async () => {
    for (const err of [new DOMException("timeout", "TimeoutError"), new TypeError("fetch failed")]) {
      const f = answers(offline(err));
      const out = await settle(fetchHistory(TEAM_ID, { left: 21 }));
      expect(out).toBeInstanceOf(FplBusyError);
      expect(out).toHaveProperty("message", "FPL did not answer");
      expect(f).toHaveBeenCalledTimes(1);
    }
  });

  it("lets a shape error out as a ZodError, not a typed FPL error", async () => {
    answers(json({ current: "x", chips: [] }));
    const err = await settle(fetchHistory(TEAM_ID, { left: 21 }));
    expect(err).toHaveProperty("name", "ZodError");
    expect(err).not.toBeInstanceOf(FplBusyError);
  });

  it("cancels the body of every non-ok answer, retried ones too, so none holds one of the Worker's connections", async () => {
    for (const code of [403, 404, 429, 503]) {
      const cancel = vi.fn();
      const f = answers(() => new Response(new ReadableStream({ cancel }), { status: code }));
      await settle(fetchHistory(TEAM_ID, { left: 21 }));
      expect(f).toHaveBeenCalledTimes(code >= 429 ? 2 : 1);
      expect(cancel).toHaveBeenCalledTimes(f.mock.calls.length);
    }
  });

  it("never puts the team ID or the URL in an error message", async () => {
    for (const answer of [status(404), status(429), status(403), html, offline(new TypeError("fetch failed"))]) {
      answers(answer);
      const err = await settle(fetchHistory(TEAM_ID, { left: 21 }));
      expect(err).toBeInstanceOf(Error);
      expect((err as Error).message).not.toMatch(/7654321|fantasy\.premierleague\.com/);
    }
  });
});

describe("manager endpoints", () => {
  it("call FPL's entry URLs with our User-Agent and a 10 s timeout signal", async () => {
    const timeout = vi.spyOn(AbortSignal, "timeout");
    const f = answers(json({ current: [], chips: [] }), json([]), json({ active_chip: null, entry_history: { event: 7, bank: 5 }, picks: [] }));
    await fetchHistory(TEAM_ID, { left: 0 });
    await fetchTransfers(TEAM_ID, { left: 0 });
    await fetchPicks(TEAM_ID, 7, { left: 0 });
    expect(f.mock.calls.map(([url]) => url)).toEqual([
      "https://fantasy.premierleague.com/api/entry/7654321/history/",
      "https://fantasy.premierleague.com/api/entry/7654321/transfers/",
      "https://fantasy.premierleague.com/api/entry/7654321/event/7/picks/",
    ]);
    const init = f.mock.calls[2][1];
    expect(init?.headers).toEqual({ "User-Agent": "Mozilla/5.0 (fpl-advisor; KMUTT student project)" });
    expect(init?.signal).toBeInstanceOf(AbortSignal);
    expect(timeout.mock.calls).toEqual([[10_000], [10_000], [10_000]]);
  });

  it("keep only the fields the advisor reads: names, past seasons and the team ID are stripped", async () => {
    answers(
      json({ current: [{ ...ROW, rank_sort: 1 }], chips: [{ name: "wildcard", event: 3, time: "x" }], past: [{ season_name: "2025/26" }], name: "Htin FC" }),
      json([{ element_in: 449, element_in_cost: 53, element_out: 32, event: 3, time: "2026-08-20T10:00:00Z", entry: 7654321 }]),
      json({
        active_chip: null,
        automatic_subs: [{ entry: 7654321, element_in: 1, element_out: 2 }],
        entry_history: { event: 7, bank: 5, total_points: 400 },
        picks: [{ element: 1, position: 1, element_type: 1, is_captain: true, is_vice_captain: false, multiplier: 2 }],
      }),
    );
    const history = await fetchHistory(TEAM_ID, { left: 0 });
    const transfers = await fetchTransfers(TEAM_ID, { left: 0 });
    const picks = await fetchPicks(TEAM_ID, 7, { left: 0 });
    expect(history).toEqual({ current: [ROW], chips: [{ name: "wildcard", event: 3 }] });
    expect(transfers).toEqual([{ element_in: 449, element_in_cost: 53, element_out: 32, event: 3, time: "2026-08-20T10:00:00Z" }]);
    expect(picks).toEqual({
      active_chip: null,
      entry_history: { event: 7, bank: 5 },
      picks: [{ element: 1, position: 1, element_type: 1, is_captain: true, is_vice_captain: false }],
    });
    expect(JSON.stringify([history, transfers, picks])).not.toMatch(/Htin FC|7654321/);
  });

  it("fetchPicks answers FplBusyError to a 404: picks are only asked for weeks history/ listed, so the team exists", async () => {
    answers(status(404));
    const err = await settle(fetchPicks(TEAM_ID, 7, { left: 21 }));
    expect(err).toBeInstanceOf(FplBusyError);
    expect(err).toHaveProperty("message", "FPL answered 404");
  });
});

describe("fetchPriceAt", () => {
  // Price history (tenths) of a player who blanked in GW2 and played twice in GW3.
  const summary = { history: [{ round: 1, value: 55 }, { round: 3, value: 56 }, { round: 3, value: 57 }, { round: 4, value: 58 }] };

  it("is the price at his first match in gameweek gw or later", async () => {
    answers(json(summary));
    expect(await fetchPriceAt(1, 1, { left: 0 })).toBe(55);
    expect(await fetchPriceAt(1, 2, { left: 0 })).toBe(56);
    expect(await fetchPriceAt(1, 3, { left: 0 })).toBe(56);
  });

  it("is null when he has no match from gw on, or FPL has no summary for him", async () => {
    answers(json(summary));
    expect(await fetchPriceAt(1, 5, { left: 0 })).toBeNull();
    answers(json({ history: [] }));
    expect(await fetchPriceAt(1, 2, { left: 0 })).toBeNull();
    answers(status(404));
    expect(await settle(fetchPriceAt(1, 2, { left: 21 }))).toBeNull();
  });

  it("lets FplBusyError through: a busy FPL is not a missing price", async () => {
    answers(status(503));
    expect(await settle(fetchPriceAt(1, 2, { left: 0 }))).toBeInstanceOf(FplBusyError);
  });
});
