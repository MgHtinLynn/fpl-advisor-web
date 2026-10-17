// POST { teamId, pending } → ManagerState (PLAN §6). The team id lives only in this body and in the
// server→FPL URLs: it is never logged, echoed or stored. Nothing here calls an LLM.
import { buildManagerState, picksGws, SeasonOverError, squadPicksOf } from "@/lib/advisor/state";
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
    // Subrequests per call, at most Workers Free's 50: 2 + 5 picks (lib/advisor/state picksGws) + 15
    // element-summary FPL calls, plus 7 Supabase queries (1 while the KG is cached; never retried) make 29, so FPL
    // calls answered 429/5xx share 21 retries, one per call at most. route.test.ts checks the count at GW38.
    // ponytail: FPL is re-fetched on every call. Cache past[] in IndexedDB if FPL starts rate-limiting.
    const retries = { left: 21 };
    const [{ kg }, history, transfers] = await Promise.all([
      loadKg(),
      fetchHistory(teamId, retries),
      fetchTransfers(teamId, retries),
    ]);
    if (!history.current.length) {
      return fail(404, "This team has no picks yet — come back after its first deadline", "no_picks");
    }
    const picks = new Map(
      await Promise.all(picksGws(history).map(async (gw) => [gw, await fetchPicks(teamId, gw, retries)] as const)),
    );
    // A manager who joined after GW1 paid that gameweek's prices for players never transferred in since
    // (up to 15 element-summary calls). ponytail: 5 at a time, under Workers' 6 open connections, so queued
    // calls don't spend their 10 s timeout waiting for a connection.
    const joined = Math.min(...history.current.map((h) => h.event));
    const bought = new Set(transfers.map((t) => t.element_in));
    const squad = joined > 1 ? (squadPicksOf(history, picks)?.picks ?? []) : [];
    const unpriced = squad.map((p) => p.element).filter((id) => !bought.has(id));
    const joinPrices = new Map<number, number>();
    for (let i = 0; i < unpriced.length; i += 5) {
      await Promise.all(
        unpriced.slice(i, i + 5).map(async (id) => {
          const price = await fetchPriceAt(id, joined, retries);
          if (price != null) joinPrices.set(id, price);
        }),
      );
    }
    return json(buildManagerState(kg, { history, transfers, picks, joinPrices }, pending));
  } catch (err) {
    if (err instanceof FplNotFoundError) return fail(404, "Team not found — check your team ID", "not_found");
    if (err instanceof FplBusyError) {
      console.warn("manager/state fpl_busy:", err.message); // FPL's status code only, so a block shows in Workers Logs
      return fail(503, "FPL is busy, try again", "fpl_busy");
    }
    if (err instanceof KgUnavailableError) return fail(503, "Game data not available yet", "kg_unavailable");
    if (err instanceof SeasonOverError) {
      return fail(503, "The season is over — advice is back before next season's first deadline", "season_over");
    }
    // Only the error's name and message: the typed errors above never carry the URL or team id, and this
    // path is left with zod shape errors and bugs.
    console.error("manager/state failed:", err instanceof Error ? `${err.name}: ${err.message}` : "unknown error");
    return fail(500, "Something went wrong", "internal");
  }
}
