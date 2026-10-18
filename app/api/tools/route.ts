// POST { name, args, state? } → one read-only tool result for the chat's tool loop in the browser (PLAN §6). Never
// calls an LLM. The body (a squad state, no team id, no past[]) is never logged.
import { adviceGw, SeasonOverError } from "@/lib/advisor/state";
import { runTool } from "@/lib/advisor/tools";
import { KgUnavailableError, loadKg } from "@/lib/kg-load";
import { toolRequestSchema } from "@/lib/schemas/tools";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, error: string, code: string) => json({ error, code }, status);

export async function POST(request: Request) {
  const body = toolRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail(400, "Bad request: expected { name, args, state }", "bad_request");

  try {
    const { kg } = await loadKg();
    // Same guard as /api/suggest: right after a deadline the KG still holds last gameweek's data.
    if (body.data.state && adviceGw(kg) !== body.data.state.gw) {
      return fail(503, "Game data is catching up with the deadline, try again in a few minutes", "kg_unavailable");
    }
    return json(runTool(kg, body.data));
  } catch (err) {
    if (err instanceof KgUnavailableError) return fail(503, "Game data not available yet", "kg_unavailable");
    if (err instanceof SeasonOverError) return fail(503, "The season is over", "season_over");
    console.error("tools failed:", err instanceof Error ? `${err.name}: ${err.message}` : "unknown error");
    return fail(500, "Something went wrong", "internal");
  }
}
