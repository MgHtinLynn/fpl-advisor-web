// Opt-in live check against the user's own Gemini key: `npm run test:gemini` (skipped by `npm test`).
// Ranks a real-snapshot squad (15 Oct 2026, GW7 next) with the production prompt, JSON schema and checks, with and
// without memory, and runs the chat's tool loop on it (tools answered by runTool, as /api/tools would).
import { describe, expect, it } from "vitest";
import { buildManagerState } from "../advisor/state";
import { suggest } from "../advisor/suggest";
import { runTool } from "../advisor/tools";
import type { FplPicks } from "../fpl";
import snapshot from "../fixtures/kg-snapshot.json";
import { buildKg } from "../kg";
import { toolRequestSchema } from "../schemas/tools";
import { ask } from "./chat";
import { PREFERRED_MODELS } from "./client";
import { rankWithLlm } from "./rank";

const key = process.env.GEMINI_API_KEY;
const live = process.env.GEMINI_LIVE === "1" && !!key;

function setup() {
    const kg = buildKg({ ...snapshot, newsFacts: [] });
    const squad: [number, number][] = [
      [1, 1], [8, 2], [32, 2], [356, 2], [40, 3], [68, 3], [368, 3], [426, 3], [411, 4], [165, 4], [79, 4],
      [226, 1], [115, 2], [229, 2], [124, 3],
    ];
    const picks: FplPicks = {
      active_chip: null,
      entry_history: { event: 6, bank: 5 },
      picks: squad.map(([element, element_type], i) => ({
        element, element_type, position: i + 1, is_captain: element === 411, is_vice_captain: element === 426,
      })),
    };
    const history = {
      current: [1, 2, 3, 4, 5, 6].map((event) => ({
        event, points: 40 + event * 3, overall_rank: 1_000_000 - event * 50_000, bank: 5, event_transfers: 0, event_transfers_cost: 0,
      })),
      chips: [],
    };
    const state = buildManagerState(kg, { history, transfers: [], picks: new Map([[6, picks]]) }, []);
    return { kg, state };
}
// GEMINI_MODEL picks another model when the first preferred one is out of free quota (limits are per model).
const conn = () => ({ provider: "gemini" as const, key: key!, model: process.env.GEMINI_MODEL ?? PREFERRED_MODELS[0] });

describe.skipIf(!live)("Gemini live", () => {
  it("ranks real candidates and passes every ID and fact check", { timeout: 120_000 }, async () => {
    const { kg, state } = setup();
    const resp = suggest(kg, state, "2026-10-16T00:00:00Z");
    const t0 = Date.now();
    const r = await rankWithLlm(resp, state, { provider: "gemini", key: key!, model: PREFERRED_MODELS[0] }, "rank");
    console.log(`Gemini ${r.model ?? "-"} in ${Date.now() - t0} ms: mode=${r.mode} checkFailed=${r.llmCheckFailed} ${r.error ?? ""}`);
    console.log(r.transfers.map((t) => `#${t.rank} ${t.id}: ${t.why ?? ""}`).join("\n"));
    expect(r.error).toBeUndefined();
    expect(r).toMatchObject({ mode: "llm", llmCheckFailed: false });
  });

  it("ranks with memory (past cases and profile in the prompt) and still passes the checks", { timeout: 120_000 }, async () => {
    const { kg, state } = setup();
    const resp = suggest(kg, state, "2026-10-16T00:00:00Z", { past: state.past, feedback: [] });
    expect(resp.cases.length).toBeGreaterThan(0);
    const r = await rankWithLlm(resp, state, conn(), "rank");
    console.log(r.transfers.map((t) => `#${t.rank} ${t.id}: ${t.why ?? ""}`).join("\n"));
    expect(r).toMatchObject({ mode: "llm", llmCheckFailed: false });
  });

  it("answers chat questions from the tools, citing what they returned", { timeout: 180_000 }, async () => {
    const { kg, state } = setup();
    const tool = async (name: string, args: unknown) => runTool(kg, toolRequestSchema.parse({ name, args, state: { ...state, past: undefined } }));
    for (const question of ["How do Haaland's next fixtures look?", "Should I sell Haaland for Watkins?"]) {
      const t0 = Date.now();
      const a = await ask({ conn: conn(), state, history: [], question, runTool: tool });
      console.log(`${question} (${Date.now() - t0} ms)\n→ ${a.text}\n  sources: ${a.sources.join(", ")}${a.choices ? ` choices: ${a.choices.map((c) => c.name).join(", ")}` : ""}`);
      expect(a.text.length).toBeGreaterThan(0);
      expect(a.sources.length + (a.choices?.length ?? 0)).toBeGreaterThan(0);
    }
  });
});
