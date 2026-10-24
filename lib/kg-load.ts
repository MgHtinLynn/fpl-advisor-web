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
  // No postgrest-js retries (up to 3 per GET, 1–4 s apart): each would be one more of the state call's 50 subrequests.
  return createClient<Database>(url, key, { auth: { persistSession: false }, db: { retry: false } });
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

  // PostgREST returns at most 1,000 rows per query and drops the rest without an error. players and
  // player_recent_apps (~800 by January), fixtures (380), teams and gameweeks stay under it; news_facts grows
  // all season, so it is read newest first and capped at that size.
  // ponytail: a note older than the newest 1,000 facts (about 6 weeks at Oct's ~22 new notes a day) loses its
  // kind and return date but keeps its text (players.news). Add a current-news view in the collector repo
  // (news_facts joined to players on player_id and news = source_text) and select from it if that bites.
  const [teams, players, fixtures, gameweeks, newsFacts, recentApps] = await Promise.all([
    db.from("teams").select("id,short_name"),
    db
      .from("players")
      .select(
        "id,web_name,first_name,second_name,team_id,position,now_cost,status,news,chance_next,ep_next,cost_change_start,minutes,selected_pct,form,total_points,penalties_order,corners_order,direct_freekicks_order",
      ),
    db.from("fixtures").select("id,gw,home_id,away_id,home_difficulty,away_difficulty,kickoff"),
    db.from("gameweeks").select("id,deadline,is_next,finished"),
    db
      .from("news_facts")
      .select("id,player_id,source_text,kind,expected_return,method")
      .order("id", { ascending: false })
      .limit(1000),
    db.from("player_recent_apps").select("player_id,n_gws,apps,full_apps,minutes,points,starts,def_contrib,xgc"),
  ]);
  for (const r of [teams, players, fixtures, gameweeks, newsFacts, recentApps]) {
    if (r.error) throw new KgUnavailableError(r.error.message);
  }
  const rows: KgRows = {
    teams: teams.data ?? [],
    players: players.data ?? [],
    fixtures: fixtures.data ?? [],
    gameweeks: gameweeks.data ?? [],
    newsFacts: newsFacts.data ?? [],
    recentApps: recentApps.data ?? [],
  };
  cache = { ranAt, kg: buildKg(rows) };
  return cache;
}
