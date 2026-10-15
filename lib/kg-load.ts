// Server-only: loads the public tables into lib/kg (ARCHITECTURE §3.4). One Supabase client per call
// (never share a client or pending promise across requests on Workers); only the plain Kg object is
// cached, keyed by the latest collector run, so a warm isolate skips the rebuild until new data lands.
import "server-only";
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";
import { buildKg, type Kg, type KgRows } from "./kg";

let cache: { ranAt: string; kg: Kg } | null = null;

export class KgUnavailableError extends Error {}

function client() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key) throw new KgUnavailableError("Supabase URL or publishable key is not set");
  return createClient<Database>(url, key, { auth: { persistSession: false } });
}

/** The knowledge graph for the latest collector run, plus that run's time (ISO). */
export async function loadKg(): Promise<{ kg: Kg; ranAt: string }> {
  const db = client();
  const run = await db
    .from("collector_runs")
    .select("ran_at")
    .eq("ok", true)
    .order("ran_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (run.error || !run.data) throw new KgUnavailableError(run.error?.message ?? "no collector run yet");
  const ranAt = run.data.ran_at;
  if (cache?.ranAt === ranAt) return cache;

  const [teams, players, fixtures, gameweeks, newsFacts] = await Promise.all([
    db.from("teams").select("*"),
    db.from("players").select("*"),
    db.from("fixtures").select("*"),
    db.from("gameweeks").select("*"),
    db.from("news_facts").select("*"),
  ]);
  for (const r of [teams, players, fixtures, gameweeks, newsFacts]) {
    if (r.error) throw new KgUnavailableError(r.error.message);
  }
  const rows: KgRows = {
    teams: teams.data ?? [],
    players: players.data ?? [],
    fixtures: fixtures.data ?? [],
    gameweeks: gameweeks.data ?? [],
    newsFacts: newsFacts.data ?? [],
  };
  cache = { ranAt, kg: buildKg(rows) };
  return cache;
}
