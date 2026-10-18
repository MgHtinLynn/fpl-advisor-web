// Chat (PLAN §6, ARCHITECTURE §3.6): the user's own Gemini key answers from our read-only tools, never from its own
// memory of football. A non-streaming tool loop in the browser; each tool call runs on /api/tools.
import type { AiConnection, ManagerState, Message, PlayerChoice } from "../contracts";
import type { ToolResult } from "../advisor/tools";
import { toolSpecs, type ToolName } from "../schemas/tools";
import { AiUnavailableError, chatTurn, FALLBACK_MODEL, type ChatMessage } from "./client";
import { squadSummary } from "./rank";

export type RunTool = (name: ToolName, args: unknown) => Promise<ToolResult>;
export type Answer = { text: string; sources: string[]; choices?: PlayerChoice[] };

/** Gemini calls per question. ponytail: each costs free-tier quota; lower it if 429s show up in chat. */
export const MAX_TURNS = 5;

const system = (state: ManagerState) => `You answer one Fantasy Premier League manager's questions about their team.
Use the tools for every fact about players, fixtures, availability, transfers and chips; never answer from your own memory of football. Look a player up with get_player before using an id you were not given.
Cite the fact ids from tool results in square brackets, like [pl:9] or [fx:71]. When a tool says a move is not allowed, say why. A second transfer in the same gameweek is only charged a hit once the first is marked as made, so say that instead of guessing.
Answer in at most 4 short sentences of plain English. You only advise; the manager makes every move in the FPL app.
The manager's squad (with FPL ids), bank, free transfers and chips left: ${JSON.stringify(squadSummary(state, true))}`;

const BRACKET = /\[([^\]]+)\]/g;
const FACT_ID = /^[a-z]+:\S+$/;

/** The answer without its citation brackets, and the cited ids that a tool really returned (never an invented one). */
export function cite(text: string, seen: Set<string>): Answer {
  const sources = new Set<string>();
  const clean = text
    .replace(BRACKET, (all, inner: string) => {
      const ids = inner.split(/[,;\s]+/).filter((x) => FACT_ID.test(x));
      if (!ids.length) return all;
      for (const id of ids) if (seen.has(id)) sources.add(id);
      return "";
    })
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/ {2,}/g, " ")
    .trim();
  return { text: clean, sources: [...sources] };
}

type AskOptions = {
  conn: AiConnection;
  state: ManagerState;
  history: Message[];
  question: string;
  runTool: RunTool;
  signal?: AbortSignal;
};

/** One question. An overloaded or unreachable model starts the question again, once, on the fallback model: from the
 *  beginning, because one model's thought signatures can't go to another. */
export async function ask(opts: AskOptions): Promise<Answer> {
  try {
    return await loop(opts);
  } catch (err) {
    if (!(err instanceof AiUnavailableError) || opts.conn.model === FALLBACK_MODEL || opts.signal?.aborted) throw err;
    return loop({ ...opts, conn: { ...opts.conn, model: FALLBACK_MODEL } });
  }
}

async function loop({ conn, state, history, question, runTool, signal }: AskOptions): Promise<Answer> {
  const messages: ChatMessage[] = [
    { role: "system", content: system(state) },
    // ponytail: the last 8 lines only, as plain text (earlier tool results aren't replayed); ask again for older ones.
    ...history.slice(-8).map((m): ChatMessage => ({ role: m.who === "user" ? "user" : "assistant", content: m.text })),
    { role: "user", content: question },
  ];
  const seen = new Set<string>();
  for (let turn = 0; turn < MAX_TURNS; turn++) {
    const msg = await chatTurn({ conn, messages, tools: toolSpecs(), signal });
    if (!msg.tool_calls?.length) return cite(msg.content ?? "", seen);
    messages.push(msg); // as received: Gemini 3's thought signatures must come back unchanged
    for (const call of msg.tool_calls) {
      let args: unknown = {};
      try {
        args = JSON.parse(call.function.arguments || "{}");
      } catch {
        // a malformed argument string goes to the tool as {}, which the route refuses
      }
      let result: ToolResult;
      try {
        result = await runTool(call.function.name as ToolName, args);
      } catch {
        result = { error: "This lookup failed. Say the data could not be checked right now.", facts: [] };
      }
      // Several players matched: ask the manager, without another Gemini call.
      if (result.choices?.length) {
        const name = (args as { name?: unknown }).name;
        return { text: `Which ${typeof name === "string" ? name : "player"} do you mean?`, sources: [], choices: result.choices };
      }
      for (const f of result.facts) seen.add(f.id);
      messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(result) });
    }
  }
  return { text: "I couldn't finish checking the data for that. Try a narrower question.", sources: [] };
}
