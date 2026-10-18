// POST SuggestRequest → SuggestResponse (PLAN §6): rule-only candidates as dashboard cards, plus the past cases and
// the profile built from the browser's memory. Never calls an LLM. The body is the state from /api/manager/state (no
// team id; its past[] carries the overall rank, used only for the rank trend) and is never logged.
import { adviceGw, SeasonOverError } from "@/lib/advisor/state";
import { suggest } from "@/lib/advisor/suggest";
import { KgUnavailableError, loadKg } from "@/lib/kg-load";
import { suggestRequestSchema } from "@/lib/schemas/suggest";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, error: string, code: string) => json({ error, code }, status);

export async function POST(request: Request) {
  const body = suggestRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail(400, "Bad request: expected { state, feedback, trigger }", "bad_request");

  try {
    // createdAt is the collector run behind the data (its `changes` rows share that time), so the browser's
    // reconsideration asks only for changes newer than what these cards already saw.
    const { kg, ranAt } = await loadKg();
    // Between a deadline and the next hourly collector run, the KG still has last gameweek's ep_next and chance.
    // Ranking then would mix two gameweeks, and the dashboard would keep those cards all week.
    // ponytail: a state built on the stale KG and ranked on the fresh one seconds later still slips through;
    // guard /api/manager/state too if that is seen.
    if (adviceGw(kg) !== body.data.state.gw) {
      return fail(503, "Game data is catching up with the deadline, try again in a few minutes", "kg_unavailable");
    }
    const { past, ...state } = body.data.state;
    return json(suggest(kg, state, ranAt, past ? { past, feedback: body.data.feedback } : undefined));
  } catch (err) {
    if (err instanceof KgUnavailableError) return fail(503, "Game data not available yet", "kg_unavailable");
    if (err instanceof SeasonOverError) {
      return fail(503, "The season is over — advice is back before next season's first deadline", "season_over");
    }
    console.error("suggest failed:", err instanceof Error ? `${err.name}: ${err.message}` : "unknown error");
    return fail(500, "Something went wrong", "internal");
  }
}
