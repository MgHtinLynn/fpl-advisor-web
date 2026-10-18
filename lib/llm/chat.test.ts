import { afterEach, describe, expect, it, vi } from "vitest";
import type { AiConnection, ManagerState } from "../contracts";
import { ask, cite, MAX_TURNS } from "./chat";

const conn: AiConnection = { provider: "gemini", key: "test-key-not-real", model: "gemini-3.5-flash" };
const state: ManagerState = {
  gw: 8,
  deadline: "2026-10-23T17:30:00Z",
  gws: [8, 9, 10, 11, 12],
  bank: 0.5,
  freeTransfers: 1,
  squadValue: 100,
  chipsLeft: ["bboost"],
  squad: [
    {
      id: 430,
      teamId: 13,
      slot: 1,
      name: "Haaland",
      club: "MCI",
      pos: "FWD",
      price: 14.5,
      purchase: 14,
      sell: 14.2,
      status: "fit",
      epNext: 8.3,
      minutes: 619,
      chance: null,
      fixtures: [],
      factIds: [],
    },
  ],
  past: [{ gw: 7, points: 61, overallRank: 123_456, bank: 0.5, transfers: [], hit: 0, captainId: 430, captain: "Haaland", chip: null }],
  pendingApplied: 0,
};
// Gemini 3 tool calls carry a thought signature; it must come back byte for byte.
const SIGNATURE = { google: { thought_signature: "sig-abc" } };
const toolCall = (name: string, args: object, id = "call_1") => ({
  role: "assistant",
  tool_calls: [{ id, type: "function", function: { name, arguments: JSON.stringify(args) }, extra_content: SIGNATURE }],
});
const reply = (message: object) => new Response(JSON.stringify({ choices: [{ message }] }), { status: 200 });

afterEach(() => vi.unstubAllGlobals());

describe("cite", () => {
  it("keeps only cited ids a tool returned and takes the brackets out of the text", () => {
    expect(cite("Fit [pl:430], home game [fx:7, xx:1]. Also [see notes].", new Set(["pl:430", "fx:7"]))).toEqual({
      text: "Fit, home game. Also [see notes].",
      sources: ["pl:430", "fx:7"],
    });
  });
});

describe("ask", () => {
  it("runs a tool, echoes the assistant message unchanged, answers the call by id and cites what came back", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(reply(toolCall("get_player", { name: "Haaland" })))
      .mockResolvedValueOnce(reply({ role: "assistant", content: "Haaland is fit [pl:430] and plays AVL away [fx:72] [pl:999]." }));
    vi.stubGlobal("fetch", fetchMock);
    const runTool = vi.fn().mockResolvedValue({ facts: [{ id: "pl:430", text: "fit" }, { id: "fx:72", text: "AVL (A)" }] });

    const a = await ask({ conn, state, history: [], question: "Is Haaland fit?", runTool });

    expect(runTool).toHaveBeenCalledWith("get_player", { name: "Haaland" });
    expect(a).toEqual({ text: "Haaland is fit and plays AVL away.", sources: ["pl:430", "fx:72"] });
    const second = JSON.parse(fetchMock.mock.calls[1][1].body);
    expect(second.messages.at(-2)).toEqual(toolCall("get_player", { name: "Haaland" })); // signature kept
    expect(second.messages.at(-1)).toMatchObject({ role: "tool", tool_call_id: "call_1" });
    expect(second.tools.map((t: { function: { name: string } }) => t.function.name)).toEqual([
      "get_player",
      "evaluate_transfer",
      "evaluate_chip",
    ]);
    // The squad goes with ids; the record (rank) and the key never do.
    const body = fetchMock.mock.calls[0][1].body as string;
    expect(body).toContain('\\"id\\":430');
    expect(body).not.toMatch(/123456|overallRank|test-key-not-real/);
  });

  it("stops at several matching players without another Gemini call", async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(reply(toolCall("get_player", { name: "Bruno" })));
    vi.stubGlobal("fetch", fetchMock);
    const choices = [{ id: 2, name: "Bruno Fernandes", club: "MUN", pos: "MID" }];
    const a = await ask({ conn, state, history: [], question: "Bruno?", runTool: async () => ({ choices, facts: [] }) });
    expect(a).toEqual({ text: "Which Bruno do you mean?", sources: [], choices });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("starts the question again on the fallback model when the chosen one is overloaded", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(new Response("overloaded", { status: 503 }))
      .mockResolvedValueOnce(reply({ role: "assistant", content: "Haaland is fit." }));
    vi.stubGlobal("fetch", fetchMock);
    const a = await ask({ conn, state, history: [], question: "Is Haaland fit?", runTool: vi.fn() });
    expect(a.text).toBe("Haaland is fit.");
    expect(fetchMock.mock.calls.map((c) => JSON.parse(c[1].body).model)).toEqual(["gemini-3.5-flash", "gemini-3.1-flash-lite"]);
  });

  it("gives up after the turn limit, and a failed tool becomes an error result for the AI", async () => {
    const fetchMock = vi.fn().mockImplementation(async () => reply(toolCall("evaluate_chip", { chip: "bboost" })));
    vi.stubGlobal("fetch", fetchMock);
    const a = await ask({ conn, state, history: [], question: "Bench Boost?", runTool: () => Promise.reject(new Error("down")) });
    expect(fetchMock).toHaveBeenCalledTimes(MAX_TURNS);
    expect(a.text).toMatch(/couldn't finish/);
    expect(JSON.parse(fetchMock.mock.calls[1][1].body).messages.at(-1).content).toContain("lookup failed");
  });
});

describe("ask, edge cases", () => {
  it("sends earlier lines as plain user and assistant text, survives bad tool arguments, and names no player it wasn't given", async () => {
    const bad = { role: "assistant", tool_calls: [{ id: "c1", type: "function", function: { name: "get_player", arguments: "{not json" } }] };
    const fetchMock = vi.fn().mockResolvedValueOnce(reply(bad));
    vi.stubGlobal("fetch", fetchMock);
    const runTool = vi.fn().mockResolvedValue({ choices: [{ id: 1, name: "A", club: "ARS", pos: "MID" }], facts: [] });
    const history = [
      { who: "user" as const, text: "Hi" },
      { who: "agent" as const, text: "Hello", sources: ["pl:1"] },
    ];
    const a = await ask({ conn, state, history, question: "That one?", runTool });
    expect(runTool).toHaveBeenCalledWith("get_player", {});
    expect(a.text).toBe("Which player do you mean?");
    const sent = JSON.parse(fetchMock.mock.calls[0][1].body).messages;
    expect(sent.slice(1)).toEqual([
      { role: "user", content: "Hi" },
      { role: "assistant", content: "Hello" },
      { role: "user", content: "That one?" },
    ]);
  });

  it("passes a rate limit straight through, and does not retry once already on the fallback model", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("slow down", { status: 429 })));
    await expect(ask({ conn, state, history: [], question: "Hi", runTool: vi.fn() })).rejects.toThrow("Gemini rate limit");
    const fetchMock = vi.fn().mockResolvedValue(new Response("overloaded", { status: 503 }));
    vi.stubGlobal("fetch", fetchMock);
    const lite = { ...conn, model: "gemini-3.1-flash-lite" };
    await expect(ask({ conn: lite, state, history: [], question: "Hi", runTool: vi.fn() })).rejects.toThrow("Gemini returned 503");
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it("answers an empty reply with an empty text", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(reply({ role: "assistant" })));
    expect(await ask({ conn, state, history: [], question: "Hi", runTool: vi.fn() })).toEqual({ text: "", sources: [] });
  });
});
