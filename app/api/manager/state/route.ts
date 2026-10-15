// POST { teamId, pending } → ManagerState (PLAN §6). The team id lives only in this body and in the
// server→FPL URLs: it is never logged, echoed or stored. Nothing here calls an LLM.
import { buildManagerState, squadPicksOf } from "@/lib/advisor/state";
import { FplBusyError, FplNotFoundError, fetchHistory, fetchPicks, fetchPriceAt, fetchTransfers } from "@/lib/fpl";
import { KgUnavailableError, loadKg } from "@/lib/kg-load";
import { managerStateRequestSchema } from "@/lib/schemas/manager";

const json = (body: unknown, status = 200) => Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const fail = (status: number, error: string, code: string) => json({ error, code }, status);

export async function POST(request: Request) {
  const body = managerStateRequestSchema.safeParse(await request.json().catch(() => null));
  if (!body.success) return fail(400, "Bad request: expected { teamId, pending }", "bad_request");
  const { teamId, pending } = body.data;

  try {
    // ponytail: FPL is re-fetched on every call (~2 + one picks call per gameweek played). Cache past[] in
    // IndexedDB if FPL starts rate-limiting.
    const [{ kg }, history, transfers] = await Promise.all([loadKg(), fetchHistory(teamId), fetchTransfers(teamId)]);
    if (!history.current.length) {
      return fail(404, "This team has no picks yet — come back after its first deadline", "no_picks");
    }
    const picks = new Map(
      await Promise.all(history.current.map(async (h) => [h.event, await fetchPicks(teamId, h.event)] as const)),
    );
    // A manager who joined after GW1 paid that gameweek's prices for players never transferred in since.
    // ponytail: up to 15 element-summary calls on top of the picks ones, so a late joiner near GW38 can pass
    // Workers Free's 50 subrequests (shown as "FPL is busy"). Fetch past picks only when past[] is read if that bites.
    const joined = Math.min(...history.current.map((h) => h.event));
    const bought = new Set(transfers.map((t) => t.element_in));
    const squad = joined > 1 ? (squadPicksOf(history, picks)?.picks ?? []) : [];
    const unpriced = squad.map((p) => p.element).filter((id) => !bought.has(id));
    const joinPrices = new Map<number, number>();
    await Promise.all(
      unpriced.map(async (id) => {
        const price = await fetchPriceAt(id, joined);
        if (price != null) joinPrices.set(id, price);
      }),
    );
    return json(buildManagerState(kg, { history, transfers, picks, joinPrices }, pending));
  } catch (err) {
    if (err instanceof FplNotFoundError) return fail(404, "Team not found — check your team ID", "not_found");
    if (err instanceof FplBusyError) return fail(503, "FPL is busy, try again", "fpl_busy");
    if (err instanceof KgUnavailableError) return fail(503, "Game data not available yet", "kg_unavailable");
    // Only the error's name and message: the typed errors above never carry the URL or team id, and this
    // path is left with zod shape errors and bugs.
    console.error("manager/state failed:", err instanceof Error ? `${err.name}: ${err.message}` : "unknown error");
    return fail(500, "Something went wrong", "internal");
  }
}
