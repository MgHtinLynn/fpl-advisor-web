// Ranks the server's candidates with the user's own Gemini key, in the browser (PLAN §2, §6).
// The answer must pass zod plus the ID/fact checks; anything else falls back to the rule-only order.
import { z } from "zod";
import type {
  AiConnection,
  Fact,
  Goal,
  ManagerState,
  Option,
  Suggestion,
  SuggestionBase,
  SuggestResponse,
  TransferSuggestion,
} from "../contracts";
import { aiErrorText, AiUnavailableError, chatCompletion, FALLBACK_MODEL, type ChatMessage } from "./client";

/** The suggestion fields rank decides; the dashboard adds id, gw, createdAt, trigger and playerIds. */
export type Ranking = Pick<Suggestion, "mode" | "llmCheckFailed" | "transfers" | "captain" | "chip" | "model"> & {
  /** Short user-facing reason when the AI could not be used. */
  error?: string;
};

const ranked = (ts: TransferSuggestion[]) => ts.map((t, i) => ({ ...t, rank: i + 1 }));

/** The server's order: transfers[0..2], captains[0], chips[0]. Also the no-key path. */
export const ruleOnly = (resp: SuggestResponse, llmCheckFailed = false, error?: string): Ranking => ({
  mode: "rule-only",
  llmCheckFailed,
  transfers: ranked(resp.cards.transfers.slice(0, 3)),
  captain: resp.cards.captains[0],
  chip: resp.cards.chips[0] ?? null,
  ...(error ? { error } : {}),
});

const Choice = z.object({ id: z.string(), why: z.string().trim().min(1), factIds: z.array(z.string()) });
type Choice = z.infer<typeof Choice>;
// No chip card (none left in this half) → no chip key, so the AI is never asked for an id that cannot exist.
function answerSchema(n: number, chip: boolean): z.ZodType<{ transfers: Choice[]; captain: Choice; chip?: Choice }> {
  const base = { transfers: z.array(Choice).length(n), captain: Choice };
  return chip ? z.object({ ...base, chip: Choice }) : z.object(base);
}

/** The transfer cards the AI is shown: the top 10 plus the roll, so saving the transfer is always an option. */
const sent = (r: SuggestResponse) => r.cards.transfers.filter((t, i) => i < 10 || t.type === "roll");

const opt = (o: Option) => `${o.name} (${o.meta})`;
const base = (c: SuggestionBase) => ({
  id: c.id,
  confidence: c.confidence.value,
  factIds: c.evidence.flatMap((e) => (e.factId ? [e.factId] : [])),
});

/** The squad, bank, free transfers and chips, the part of the payload chat shares. Public FPL data only: never a
 *  team id, manager name, team name or past[] (ManagerState's squad players carry their club `teamId`; it is left
 *  out so the payload test can grep for it). `ids` adds the players' FPL ids, which chat's tools take. */
export const squadSummary = (state: ManagerState, ids = false) => ({
  gameweek: state.gw,
  bank: state.bank,
  freeTransfers: state.freeTransfers,
  chipsLeft: state.chipsLeft,
  squad: state.squad.map((p) => ({
    ...(ids ? { id: p.id } : {}),
    name: p.name,
    pos: p.pos,
    club: p.club,
    sell: p.sell,
    epNext: p.epNext,
    status: p.status,
    chance: p.chance,
  })),
});

function payload(resp: SuggestResponse, state: ManagerState, goal?: Goal) {
  return {
    goal: goal ?? null,
    ...squadSummary(state),
    candidates: {
      transfers: sent(resp).map((t) => ({
        ...base(t),
        ...(t.type === "transfer" ? { sell: opt(t.sell), buy: opt(t.buy) } : { roll: opt(t.roll) }),
        gain: `${t.gain} (${t.gainLabel})`,
        hit: t.hit,
        bankAfter: t.bankAfter,
        ftNextGw: t.ftAfter, // next gameweek's count, like the roll card's
      })),
      captains: resp.cards.captains.slice(0, 5).map((c) => ({
        ...base(c),
        captain: opt(c.captain),
        vice: opt(c.vice),
        points: `${c.points} (${c.pointsLabel})`,
      })),
      chips: resp.cards.chips.map((c) => ({ ...base(c), hold: opt(c.hold), play: opt(c.play), note: c.note })),
    },
    facts: resp.facts.map((f) => ({ id: f.id, text: f.text })),
    pastCases: resp.cases,
    profile: resp.profile,
  };
}

const system = (n: number, chip: boolean) => `You are an assistant for Fantasy Premier League (FPL) managers. Code has already computed and checked every candidate move; you only choose and explain. Never invent players, numbers or moves.
Pick from the candidates in the user's JSON:
- transfers: exactly ${n} distinct ids from candidates.transfers, best first ("roll" means saving the free transfer). The picked transfers must sell different players and buy different players ("roll" sells and buys nobody).
- captain: 1 id from candidates.captains.
${chip ? '- chip: 1 id from candidates.chips. "chip:3xc:play" triples the captain, so pick it only with the first captain candidate.\n' : ""}Each list is in rule order, best first. "gain" and "points" are estimated FPL points; "confidence" is 0 to 1 and computed by code.
For each pick give "why": at most 2 short sentences in plain English, and "factIds": ids copied from "facts" that support it. Cite no other ids.
Respect the manager's goal: "rank" means protect their overall rank (prefer safe, widely owned picks); "rival" means chase a league rival (accept more risk for upside); null means balance both. Ownership is in the "ow:" facts; cite them when the goal decides a pick.
"profile" is what the manager's record and answers show (also "pf:" facts). Let it shape your reasons (for example, say why a hit is worth it to someone who rarely takes one); it never changes which moves are allowed.
"pastCases" are up to 3 of the manager's past gameweeks most like this one, with what they did and how it went (also "ep:" facts). Cite one when it supports a pick.`;

/** The checked card with the AI's why, and its cited facts first (added from facts when the card lacks them). */
function resolve<T extends SuggestionBase>(cards: T[], c: Choice, facts: Map<string, Fact>): T | undefined {
  const card = cards.find((x) => x.id === c.id);
  if (!card || !c.factIds.every((id) => facts.has(id))) return undefined;
  const cited = [...new Set(c.factIds)].flatMap((id) => {
    const own = card.evidence.filter((e) => e.factId === id); // e.g. "Exp. points" and "Sample size" share pl:<id>
    const f = facts.get(id)!;
    return own.length ? own : [{ src: f.src, text: f.text, meta: f.meta, factId: id }];
  });
  const rest = card.evidence.filter((e) => !e.factId || !c.factIds.includes(e.factId));
  return { ...card, why: c.why, evidence: [...cited, ...rest] };
}

/** True when no two of these cards sell, or buy, the same player (the roll moves nobody). A sold player is in the
 *  squad and a bought one never is, so the two can't collide. */
const distinctMoves = (ts: TransferSuggestion[]) => {
  const ids = ts.flatMap((t) => (t.move?.outId == null ? [] : [t.move.outId, t.move.inId]));
  return new Set(ids).size === ids.length;
};

/** The AI's order if its answer passes every check, else null. */
function check(content: string, resp: SuggestResponse, n: number, hasChip: boolean) {
  let json: unknown;
  try {
    json = JSON.parse(content);
  } catch {
    return null;
  }
  const parsed = answerSchema(n, hasChip).safeParse(json);
  if (!parsed.success) return null;
  const a = parsed.data;
  if (new Set(a.transfers.map((c) => c.id)).size !== a.transfers.length) return null;
  const facts = new Map(resp.facts.map((f) => [f.id, f]));
  const transfers = a.transfers.map((c) => resolve(sent(resp), c, facts));
  const captain = resolve(resp.cards.captains, a.captain, facts);
  const chip = a.chip ? resolve(resp.cards.chips, a.chip, facts) : null;
  if (!captain || (hasChip && !chip) || transfers.some((t) => !t)) return null;
  // Triple Captain triples the captain: its play card is built for captains[0] (same estimate, same order).
  if (chip?.id === "chip:3xc:play" && captain.id !== resp.cards.captains[0]?.id) return null;
  // Different sells and buys, whenever the rule-only top n shows that is possible.
  const picked = transfers as TransferSuggestion[];
  if (distinctMoves(resp.cards.transfers.slice(0, n)) && !distinctMoves(picked)) return null;
  return { transfers: ranked(picked), captain, chip: chip ?? null };
}

/** Never throws: any AI error or failed check gives the rule-only order. */
export async function rankWithLlm(
  resp: SuggestResponse,
  state: ManagerState,
  conn: AiConnection,
  goal?: Goal,
  /** Aborted when the run is superseded or the AI is disconnected: no retry then. */
  signal?: AbortSignal,
): Promise<Ranking> {
  try {
    const n = Math.min(3, resp.cards.transfers.length);
    const hasChip = resp.cards.chips.length > 0;
    const schema = z.toJSONSchema(answerSchema(n, hasChip));
    delete schema.$schema; // Gemini's schema subset may reject the meta keyword
    const messages: ChatMessage[] = [
      { role: "system", content: system(n, hasChip) },
      { role: "user", content: JSON.stringify(payload(resp, state, goal)) },
    ];
    const ask = (model: string) =>
      chatCompletion({
        conn: { ...conn, model },
        messages,
        responseFormat: { type: "json_schema", json_schema: { name: "fpl_ranking", strict: true, schema } },
        signal,
      });
    let model = conn.model;
    let content: string;
    try {
      content = await ask(model);
    } catch (err) {
      // Unavailable (retired 404, overloaded 503, other errors, unreachable or too slow): one retry on the fast lite
      // model before falling back to rules.
      if (!(err instanceof AiUnavailableError) || model === FALLBACK_MODEL || signal?.aborted) throw err;
      model = FALLBACK_MODEL;
      content = await ask(model);
    }
    const picked = check(content, resp, n, hasChip);
    return picked ? { mode: "llm", llmCheckFailed: false, model, ...picked } : ruleOnly(resp, true);
  } catch (err) {
    return ruleOnly(resp, false, aiErrorText(err));
  }
}
