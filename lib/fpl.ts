// Server-only client for FPL's public manager endpoints, plus element-summary for past prices (no CORS, so never
// from the browser). ARCHITECTURE §3.1.
// Only the fields we use are parsed (zod strips the rest, so manager and team names never get past here).
// Errors never carry the URL or the team id.
// entry/{id}/ is not fetched: history/ 404s the same way for an unknown team, and entry/ is the endpoint with the names.
import "server-only";
import { z } from "zod";

export class FplNotFoundError extends Error {}
export class FplBusyError extends Error {}

const historySchema = z.object({
  current: z.array(
    z.object({
      event: z.number(),
      points: z.number(),
      overall_rank: z.number().nullable(),
      /** tenths of £m */
      bank: z.number(),
      event_transfers: z.number(),
      event_transfers_cost: z.number(),
    }),
  ),
  // name stays a string: an unknown chip must not break the parse (lib/advisor/chips.ts filters it).
  chips: z.array(z.object({ name: z.string(), event: z.number() })),
});

const transfersSchema = z.array(
  z.object({
    element_in: z.number(),
    /** tenths of £m */
    element_in_cost: z.number(),
    element_out: z.number(),
    event: z.number(),
    time: z.string(),
  }),
);

const picksSchema = z.object({
  active_chip: z.string().nullable(),
  entry_history: z.object({ event: z.number(), bank: z.number() }),
  picks: z.array(
    z.object({
      element: z.number(),
      /** 1–11 starters, 12–15 bench */
      position: z.number(),
      element_type: z.number(),
      is_captain: z.boolean(),
      is_vice_captain: z.boolean(),
    }),
  ),
});

const summarySchema = z.object({
  /** One row per match played (or not) this season, oldest first. value: price then, tenths of £m. */
  history: z.array(z.object({ round: z.number(), value: z.number() })),
});

export type FplHistory = z.infer<typeof historySchema>;
export type FplTransfer = z.infer<typeof transfersSchema>[number];
export type FplPicks = z.infer<typeof picksSchema>;

const BASE = "https://fantasy.premierleague.com/api/";
const HEADERS = { "User-Agent": "Mozilla/5.0 (fpl-advisor; KMUTT student project)" };

/** Retries one request's FPL calls may still spend, so together they stay within Workers' 50 subrequests. Each
 *  call retries a 429/5xx once at most. */
export type Retries = { left: number };

async function get<T>(path: string, schema: z.ZodType<T>, retries: Retries): Promise<T> {
  for (let retried = false; ; retried = true) {
    let res: Response | undefined;
    let body: unknown;
    try {
      res = await fetch(BASE + path, { headers: HEADERS, signal: AbortSignal.timeout(10_000) });
      // An unread body holds one of the Worker's 6 connections until the runtime gives up on it.
      if (!res.ok) await res.body?.cancel().catch(() => {});
      if (res.status === 404) throw new FplNotFoundError("FPL has no such team");
      if (res.status === 429 || res.status >= 500) {
        if (retried || retries.left <= 0) throw new FplBusyError(`FPL answered ${res.status}`);
        retries.left--;
        await new Promise((r) => setTimeout(r, 500));
        continue;
      }
      if (!res.ok) throw new FplBusyError(`FPL answered ${res.status}`);
      body = await res.json();
    } catch (err) {
      if (err instanceof FplNotFoundError || err instanceof FplBusyError) throw err;
      // timeout, network error, or a non-JSON page ("The game is being updated")
      throw new FplBusyError(res ? `FPL answered ${res.status} without JSON` : "FPL did not answer");
    }
    return schema.parse(body);
  }
}

export const fetchHistory = (teamId: string, retries: Retries) => get(`entry/${teamId}/history/`, historySchema, retries);
export const fetchTransfers = (teamId: string, retries: Retries) =>
  get(`entry/${teamId}/transfers/`, transfersSchema, retries);
// Picks and element-summary are only asked for what history/ and picks named, so their 404 is FPL mid-update,
// never an unknown team.
export const fetchPicks = (teamId: string, gw: number, retries: Retries) =>
  get(`entry/${teamId}/event/${gw}/picks/`, picksSchema, retries).catch((err) => {
    throw err instanceof FplNotFoundError ? new FplBusyError("FPL answered 404") : err;
  });

/** A player's price (tenths) at his first match of gameweek `gw` or later; null when he has none (or no summary). */
export async function fetchPriceAt(playerId: number, gw: number, retries: Retries) {
  const summary = await get(`element-summary/${playerId}/`, summarySchema, retries).catch((err) => {
    if (err instanceof FplNotFoundError) return null;
    throw err;
  });
  return summary?.history.find((h) => h.round >= gw)?.value ?? null;
}
