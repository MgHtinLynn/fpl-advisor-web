// POST SuggestRequest → SuggestResponse (PLAN §6): rule-only candidates as dashboard cards. Never calls an
// LLM. The body is the state from /api/manager/state (no team id) and is never logged.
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
    return json(suggest(kg, body.data.state, ranAt));
  } catch (err) {
    if (err instanceof KgUnavailableError) return fail(503, "Game data not available yet", "kg_unavailable");
    console.error("suggest failed:", err instanceof Error ? `${err.name}: ${err.message}` : "unknown error");
    return fail(500, "Something went wrong", "internal");
  }
}
