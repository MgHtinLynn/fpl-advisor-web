"use client";

import Link from "next/link";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ErrorBox, post, toLoadError, type LoadError } from "@/components/app-shell/error-box";
import type { Feedback, Goal, ManagerState, ManagerStateRequest, PastGw, PendingMove, Suggestion } from "@/lib/contracts";
import { decisionRows, seasonRows, type Points } from "@/lib/history";
import { store, type StoreKey } from "@/lib/store";
import { supabase } from "@/lib/supabase";
import { DataPanel } from "./data-panel";
import { DecisionFilter, type Filter } from "./decision-filter";
import { DecisionTable, SeasonTable } from "./decision-table";
import { HistorySummary } from "./history-summary";
import { ProfilePanel } from "./profile-panel";

// A blocked store (private mode) reads as empty; History still shows the FPL record for this visit.
const read = <T,>(key: StoreKey) => store.get<T>(key).catch(() => undefined);

/**
 * FPL points per player for each finished gameweek, read by gameweek only, so no player or team id is in a URL.
 * ponytail: one read per gameweek (about 670 rows, about 800 by January, under PostgREST's 1,000-row cap), so 37
 * reads (about 1 MB) by May. Read from a per-gameweek view if History gets slow.
 */
async function loadPoints(gws: number[]): Promise<Points> {
  const pts: Points = new Map();
  const db = supabase;
  if (!db) return pts; // no Supabase config: results show "—"
  await Promise.all(
    gws.map(async (gw) => {
      const { data, error } = await db.from("player_gw_stats").select("player_id, points").eq("gw", gw);
      if (error) throw error;
      // Present only with rows, so a gameweek the collector hasn't filled shows "—", not a made-up 0.
      if (data.length) pts.set(gw, new Map(data.map((r) => [r.player_id, r.points ?? 0])));
    }),
  );
  return pts;
}

type Local = { teamId?: string; all: Suggestion[]; feedback: Feedback[]; pending: PendingMove[]; goal: Goal | null };
const EMPTY: Local = { all: [], feedback: [], pending: [], goal: null };

async function readLocal(): Promise<Local> {
  const [teamId, all, feedback, pending, goal] = await Promise.all([
    read<string>("teamId"),
    read<Suggestion[]>("suggestions"),
    read<Feedback[]>("feedback"),
    read<PendingMove[]>("pending"),
    read<Goal>("goal"),
  ]);
  return { teamId: teamId || undefined, all: all ?? [], feedback: feedback ?? [], pending: pending ?? [], goal: goal ?? null };
}

const matches = (e: ReturnType<typeof decisionRows>[number], f: Filter) =>
  f === "all" ? true : f === "rechecked" ? e.rechecked : f === "captain" ? e.kind === "captain" : e.decision === f;

const PULSE = "rounded-xl border bg-card motion-safe:animate-pulse";

/** Client boundary: the season comes live from FPL (never stored), the decisions from this device. */
export function History() {
  const [filter, setFilter] = useState<Filter>("all");
  const [local, setLocal] = useState<Local | null>(null); // null while IndexedDB is read
  const [past, setPast] = useState<PastGw[] | null>(null);
  const [pts, setPts] = useState<Points>(() => new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<LoadError | null>(null);
  const run = useRef(0); // bumped by every load and by Delete all: an older load's results are dropped

  // ponytail: every visit re-fetches the manager's FPL record (the full state call, up to 28 subrequests) and keeps
  // past[] in memory only. If FPL starts rate-limiting, cache past[] in IndexedDB and leave it out of exportJson
  // (overall rank plus weekly points can identify a manager). The state call also throws "the season is over"
  // (lib/advisor/state adviceGw) once GW38 is finished, so History goes dark from late May to FPL's July reset; add
  // an off-season path that returns past[] alone before then.
  async function loadRecord(teamId: string) {
    const id = ++run.current;
    const live = () => id === run.current;
    setBusy(true);
    try {
      // The team id goes only in this POST body. No pending moves: past[] is the same with or without them.
      const st = await post<ManagerState>("/api/manager/state", { teamId, pending: [] } satisfies ManagerStateRequest);
      if (!live()) return;
      setPast(st.past);
      const pts = await loadPoints(st.past.map((p) => p.gw));
      if (!live()) return;
      setPts(pts);
      setError(null);
    } catch (e) {
      if (live()) setError(toLoadError(e));
    } finally {
      if (live()) setBusy(false);
    }
  }

  const onLoaded = useEffectEvent((l: Local) => {
    setLocal(l);
    if (l.teamId) void loadRecord(l.teamId);
  });
  useEffect(() => {
    const id = run.current; // a Delete all before IndexedDB answers drops these pre-delete reads
    void readLocal().then((l) => id === run.current && onLoaded(l));
  }, []);

  function changeGoal(goal: Goal) {
    setLocal((l) => ({ ...(l ?? EMPTY), goal }));
    void store.set("goal", goal).catch(() => {}); // the Dashboard reads it on its next load
  }

  function onDeleted() {
    run.current++; // a load still in flight must not put the deleted team's record back
    setBusy(false);
    setLocal(EMPTY);
    setPast(null);
    setPts(new Map());
    setError(null);
  }

  const l = local ?? EMPTY;
  const season = past ? seasonRows(past, pts) : null;
  const entries = decisionRows(l.all, l.feedback, past, pts);
  const loading = local == null || (busy && !past);
  const noRecord = loading
    ? "Loading your FPL record…"
    : l.teamId
      ? "Couldn’t load your FPL record. See the message above."
      : "Add your team ID to see your season.";

  return (
    <>
      {error ? <ErrorBox error={error} busy={busy} onRetry={() => l.teamId && void loadRecord(l.teamId)} /> : null}
      <HistorySummary entries={entries} season={season} noRecord={noRecord} />

      <section aria-labelledby="season-h" className="flex flex-col gap-3">
        <div className="flex flex-col gap-1">
          <h2 id="season-h" className="text-xl font-bold">
            Your season
          </h2>
          <p className="text-meta text-muted-foreground">
            From your FPL record. Transfer results are the points of the players you bought minus the players you sold,
            minus hits. Captains are shown for your last 5 gameweeks.
          </p>
        </div>
        {loading ? (
          <>
            <p role="status" className="text-sm text-muted-foreground">
              Loading your season from FPL…
            </p>
            <div aria-hidden="true" className={`${PULSE} h-48`} />
          </>
        ) : season ? (
          <SeasonTable rows={season} />
        ) : (
          <p className="rounded-xl border bg-card px-4.5 py-6 text-sm text-ink-2">
            {noRecord} {l.teamId ? null : <Link href="/">Add your team ID</Link>}
          </p>
        )}
      </section>

      <div className="flex flex-wrap items-start gap-5">
        <section aria-labelledby="log-h" className="flex min-w-0 flex-[999_1_640px] flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
            <h2 id="log-h" className="text-xl font-bold">
              Decision log
            </h2>
            <div className="flex-auto" />
            <DecisionFilter value={filter} onChange={setFilter} />
          </div>
          <DecisionTable
            rows={entries.filter((e) => matches(e, filter))}
            emptyText={
              entries.length
                ? "No suggestions match this filter."
                : "No suggestions saved on this device yet. Suggestions from the Dashboard and your Accept / Reject decisions appear here, with results once each gameweek finishes."
            }
          />
        </section>
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
          <ProfilePanel past={past} noRecord={noRecord} goal={l.goal} onGoal={changeGoal} />
          <DataPanel
            counts={{
              versions: l.all.length,
              decisions: l.feedback.length,
              ratings: l.feedback.filter((f) => f.rating != null).length,
              pending: l.pending.length,
            }}
            hasTeam={!!l.teamId}
            onDeleted={onDeleted}
          />
        </div>
      </div>
    </>
  );
}
