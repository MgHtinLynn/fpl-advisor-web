"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import type {
  AiConnection,
  Decision,
  Feedback,
  Goal,
  ManagerState,
  ManagerStateRequest,
  Message,
  PendingMove,
  Suggestion,
  SuggestionBase,
  SuggestRequest,
  SuggestResponse,
} from "@/lib/contracts";
import {
  cardsOf,
  clashes,
  recheckWindow,
  movesKey,
  playerNames,
  rechecksFromChanges,
  rechecksOf,
  sameMove,
  serverMoves,
  toSuggestion,
  upsertFeedback,
  withRechecks,
  type Recheck,
} from "@/lib/dashboard/suggestions";
import { getAiConnection } from "@/lib/llm/connection";
import { rankWithLlm, ruleOnly } from "@/lib/llm/rank";
import { MAX_PENDING } from "@/lib/schemas/manager";
import { store, type StoreKey } from "@/lib/store";
import { supabase } from "@/lib/supabase";
import { CaptainCard } from "./captain-card";
import { ChatPanel } from "./chat-panel";
import { ChipCard } from "./chip-card";
import { ConnectAiPanel } from "./connect-ai-panel";
import { FdrLegend } from "./fdr-legend";
import { GoalQuestionBanner } from "./goal-question-banner";
import { PendingMovesBar } from "./pending-moves-bar";
import { ReconsiderationBanner } from "./reconsideration-banner";
import { SquadTable } from "./squad-table";
import { StatusStrip } from "./status-strip";
import { SuggestionCard, TransferBody, type CardView } from "./suggestion-card";

type Trigger = SuggestRequest["trigger"];
type LoadError = { status: number; message: string };
type Work = (live: () => boolean) => Promise<void>;
/** What a suggest run needs, passed explicitly so async work never reads a stale render. */
type Ctx = {
  st: ManagerState;
  conn: AiConnection | null;
  goal: Goal | null;
  pending: PendingMove[];
  feedback: Feedback[];
};

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** POST to our own routes. A failure carries the status and the route's `error` text, never the request body. */
async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new HttpError(res.status, typeof data?.error === "string" ? data.error : "");
  return data as T;
}

function toLoadError(e: unknown): LoadError {
  if (!(e instanceof HttpError)) return { status: 0, message: "Couldn’t reach the server. Check your connection." };
  // 404 (no such team, or no picks yet) and 503 (FPL busy, game data not loaded) carry readable text from the route.
  if (e.status === 404) return { status: 404, message: e.message || "Team not found — check your team ID" };
  if (e.status === 503) return { status: 503, message: e.message || "FPL is busy, try again" };
  return { status: e.status, message: "Something went wrong. Try again." };
}

// A blocked store (private mode) only costs persistence; the dashboard still works for this visit.
const read = <T,>(key: StoreKey) => store.get<T>(key).catch(() => undefined);
const write = (key: StoreKey, value: unknown) => store.set(key, value).catch(() => {});

function modeLine(s: Suggestion, connected: boolean, error?: string) {
  if (s.mode === "llm") return `Ranked by your AI (${s.model ?? "Gemini"})`;
  if (s.llmCheckFailed) return "Your AI’s answer failed a check, so these are ranked by rules";
  if (error) return `Ranked by rules · ${error}`;
  return connected ? "Ranked by rules" : "Ranked by rules · connect your Gemini key for explanations";
}

/** The gameweek a move made now is for: the next one once the state's deadline has passed. */
const moveGw = (st: ManagerState) => (Date.now() >= Date.parse(st.deadline) ? Math.min(38, st.gw + 1) : st.gw);

const PULSE = "rounded-xl border bg-card motion-safe:animate-pulse";

function CardSkeletons() {
  return (
    <div aria-hidden="true" className="flex flex-col gap-3.5">
      {[0, 1, 2].map((i) => (
        <div key={i} className={`${PULSE} h-56`} />
      ))}
    </div>
  );
}

function ErrorBox({ error, busy, onRetry }: { error: LoadError; busy: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-danger-border bg-danger-subtle px-4.5 py-3.5"
    >
      <p className="grow basis-80 text-sm font-semibold text-danger-ink">{error.message}</p>
      {error.status === 404 ? (
        <Link href="/" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold">
          Check your team ID
        </Link>
      ) : (
        <Button variant="outline" onClick={onRetry}>
          {busy ? "Retrying…" : "Retry"}
        </Button>
      )}
    </div>
  );
}

/** Client boundary: everything personal comes from IndexedDB after mount, so the prerendered shell is the skeleton. */
export function Dashboard() {
  const router = useRouter();
  const [state, setState] = useState<ManagerState | null>(null);
  const [all, setAll] = useState<Suggestion[]>([]);
  const [pending, setPending] = useState<PendingMove[]>([]);
  const [feedback, setFeedback] = useState<Feedback[]>([]);
  const [goal, setGoal] = useState<Goal | null>(null);
  const [askGoal, setAskGoal] = useState(false);
  const [conn, setConn] = useState<AiConnection | null>(null);
  const [rankError, setRankError] = useState<string>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState<LoadError | null>(null);
  const [open, setOpen] = useState<string | null>(); // undefined = the first card's reasons open
  const [ratings, setRatings] = useState<Record<string, number>>({});
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const chatInput = useRef<HTMLInputElement>(null);
  const teamId = useRef(""); // sent only in the /api/manager/state body
  const lastResp = useRef<SuggestResponse | null>(null); // for re-ranking when the AI connection changes
  const run = useRef(0);
  // Retry re-runs what failed: after a failed pending re-run, a fresh load would show the older stored version as is.
  const lastWork = useRef<Work | null>(null);
  const aborter = useRef<AbortController | null>(null); // the live run's Gemini call

  /** Runs async work; when a newer run starts (another pending change, a retry), this one's results are dropped.
   *  An error stays up until a run succeeds, so a focused Retry button is not pulled out from under the user. */
  async function task(work: Work) {
    lastWork.current = work;
    aborter.current?.abort(); // a superseded run's Gemini call stops (and is not retried)
    aborter.current = new AbortController();
    const id = ++run.current;
    const live = () => id === run.current;
    setBusy(true);
    try {
      await work(live);
      if (live()) setError(null);
    } catch (e) {
      if (live()) setError(toLoadError(e));
    } finally {
      if (live()) setBusy(false);
    }
  }

  const fetchState = (p: PendingMove[]) =>
    post<ManagerState>("/api/manager/state", { teamId: teamId.current, pending: serverMoves(p) } satisfies ManagerStateRequest);

  /** Writes only while the team that started the run is still the saved one: after Delete all or a team change,
   *  a run still in flight must not write the old team's data back.
   *  ponytail: check then write is two IndexedDB transactions, a few ms of race. */
  const save = async (key: StoreKey, value: unknown) => {
    if ((await read<string>("teamId")) === teamId.current) await write(key, value);
  };

  /** Re-check notes for changes between the previous version's data and this one's, whatever started the run (a
   *  pending or connection run can replace a reconsideration). Best effort: a failed read adds none. */
  async function changesSince(prev: Suggestion | undefined, createdAt: string, ctx: Ctx) {
    const w = recheckWindow(prev, createdAt);
    if (!w || !prev || !supabase || !prev.playerIds.length) return new Map<number, Recheck>();
    const { data } = await supabase
      .from("changes")
      .select("player_id, collected_at, field, old_value, new_value")
      .in("player_id", prev.playerIds)
      .gt("collected_at", w.from)
      .lte("collected_at", w.to)
      .order("collected_at");
    const names = playerNames(ctx.st.squad, [...ctx.pending, ...cardsOf(prev).flatMap((c) => c.move ?? [])]);
    return rechecksFromChanges(data ?? [], names);
  }

  /** Ranks with the user's AI (or by rules), appends the version to the store (old ones stay for History), shows it. */
  async function publish(
    r: SuggestResponse,
    ctx: Ctx,
    trigger: Trigger,
    live: () => boolean,
    rechecks = new Map<number, Recheck>(),
  ) {
    const signal = aborter.current?.signal; // this run's: read before the first await
    const ranked = ctx.conn ? await rankWithLlm(r, ctx.st, ctx.conn, ctx.goal ?? undefined, signal) : ruleOnly(r);
    if (!live()) return;
    const stored = (await read<Suggestion[]>("suggestions")) ?? [];
    const fresh = await changesSince(stored.findLast((x) => x.gw === r.gw), r.createdAt, ctx);
    if (!live()) return;
    const s = withRechecks(toSuggestion(r, ranked, trigger, ctx.pending), new Map([...fresh, ...rechecks]));
    setRankError(ranked.error);
    setAll((prev) => [...prev, s]);
    await save("suggestions", [...stored, s]);
  }

  async function suggest(ctx: Ctx, trigger: Trigger, live: () => boolean, rechecks?: Map<number, Recheck>) {
    const body: SuggestRequest = { state: ctx.st, feedback: ctx.feedback, goal: ctx.goal ?? undefined, trigger };
    const r = await post<SuggestResponse>("/api/suggest", body);
    if (!live()) return;
    lastResp.current = r;
    await publish(r, ctx, trigger, live, rechecks);
  }

  /** Browser reconsideration (ARCHITECTURE §3.7): re-run when a watched player changed after the suggestion's data.
   *  createdAt is the collector run the cards were built from (raw from Postgres, so the comparison is exact); a
   *  re-run stores a newer one, so a change is re-checked until a version has seen it. */
  async function reconsider(latest: Suggestion, ctx: Ctx, live: () => boolean) {
    if (!supabase || !latest.playerIds.length) return;
    const { data } = await supabase
      .from("changes")
      .select("player_id, collected_at, field, old_value, new_value")
      .in("player_id", latest.playerIds)
      .gt("collected_at", latest.createdAt)
      .order("collected_at");
    if (!data?.length || !live()) return; // best effort: a failed read just skips this check
    const names = playerNames(ctx.st.squad, [...ctx.pending, ...cardsOf(latest).flatMap((c) => c.move ?? [])]);
    await suggest(ctx, "reconsideration", live, rechecksFromChanges(data, names));
  }

  const load = () =>
    task(async (live) => {
      const id = await read<string>("teamId");
      if (!id) return router.replace("/");
      teamId.current = id;
      const [stored, savedPending, fb, g, c] = await Promise.all([
        read<Suggestion[]>("suggestions"),
        read<PendingMove[]>("pending"),
        read<Feedback[]>("feedback"),
        read<Goal>("goal"),
        getAiConnection().catch(() => null),
      ]);
      let p = savedPending ?? [];
      let st = await fetchState(p);
      // Moves for a passed deadline are in the live picks by now (or were never made), so they go.
      const current = p.filter((m) => (m.gw ?? 0) >= st.gw);
      if (current.length < p.length) {
        p = current;
        await save("pending", p);
        st = await fetchState(p);
      }
      if (!live()) return;
      setState(st);
      setPending(p);
      setAll(stored ?? []);
      setFeedback(fb ?? []);
      setGoal(g ?? null);
      setAskGoal(!g);
      setConn(c);
      const ctx: Ctx = { st, conn: c, goal: g ?? null, pending: p, feedback: fb ?? [] };
      const latest = stored?.findLast((s) => s.gw === st.gw);
      // A stored suggestion for this gameweek is shown as is (no AI call) unless reconsideration finds a change,
      // or it fell back to rules while a key is connected (Gemini was busy, or the key came mid-run).
      // ponytail: a key that keeps failing re-ranks, and stores a version, on every load.
      if (!latest) await suggest(ctx, "initial", live);
      // Built for other pending moves (a pending re-run was interrupted): its cards are for another squad.
      else if ((latest.pendingKey ?? "") !== movesKey(p)) await suggest(ctx, "pending", live);
      else if (c && latest.mode === "rule-only" && !latest.llmCheckFailed) {
        await suggest(ctx, latest.trigger, live, rechecksOf(latest));
      } else await reconsider(latest, ctx, live);
    });

  const retry = () => void (lastWork.current ? task(lastWork.current) : load());

  const onMount = useEffectEvent(() => void load());
  useEffect(() => onMount(), []);

  function changePending(next: PendingMove[]) {
    setPending(next);
    void save("pending", next);
    // The state route overlays transfers and chips, so a captain move leaves the squad (and the cards) as they are.
    if (movesKey(next) === movesKey(pending)) return;
    lastResp.current = null; // that answer was for the old squad
    void task(async (live) => {
      const st = await fetchState(next);
      if (!live()) return;
      setState(st);
      await suggest({ st, conn, goal, pending: next, feedback }, "pending", live);
    });
  }

  if (!state) {
    return error ? (
      <ErrorBox error={error} busy={busy} onRetry={retry} />
    ) : (
      <>
        <p role="status" className="sr-only">
          Loading your team…
        </p>
        <div aria-hidden="true" className="grid grid-cols-[repeat(auto-fit,minmax(170px,1fr))] gap-3">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className={`${PULSE} h-26`} />
          ))}
        </div>
        <CardSkeletons />
      </>
    );
  }

  const sugg = all.findLast((s) => s.gw === state.gw);
  const gwIds = new Set(all.filter((s) => s.gw === state.gw).map((s) => s.id));
  const cards = sugg ? cardsOf(sugg) : [];
  const openId = open === undefined ? sugg?.transfers[0]?.id : open;
  const status = busy
    ? sugg
      ? "Updating suggestions…"
      : "Working out your suggestions…"
    : sugg
      ? modeLine(sugg, Boolean(conn), rankError)
      : "";

  function changeConnection(c: AiConnection | null) {
    const same = c?.key === conn?.key && c?.model === conn?.model;
    setConn(c);
    if (same || !state) return;
    // Same answer, new ranking: keep the version's trigger and its re-check notes. With no answer for this squad in
    // memory (a pending re-run failed or is still running, or there is no version yet), the state is fetched again.
    const ctx: Ctx = { st: state, conn: c, goal, pending, feedback };
    const r = lastResp.current?.gw === state.gw ? lastResp.current : null;
    const trigger = sugg?.trigger ?? "initial";
    const rechecks = sugg && rechecksOf(sugg);
    void task(async (live) => {
      if (r) return publish(r, ctx, trigger, live, rechecks);
      const st = await fetchState(pending);
      if (!live()) return;
      setState(st);
      await suggest({ ...ctx, st }, trigger, live, rechecks);
    });
  }

  function saveFeedback(card: SuggestionBase, decision: Decision, rating?: number) {
    const next = upsertFeedback(feedback, {
      suggestionId: sugg!.id,
      candidateId: card.id,
      decision,
      rating,
      at: new Date().toISOString(),
    });
    setFeedback(next);
    void save("feedback", next);
  }

  // A decision follows its candidate across this gameweek's versions, so a re-run keeps what you decided.
  const feedbackFor = (card: SuggestionBase) =>
    feedback.findLast((f) => f.candidateId === card.id && gwIds.has(f.suggestionId));
  const isMade = (move?: PendingMove) => !!move && pending.some((m) => sameMove(m, move));

  function decide(card: SuggestionBase, d: Decision) {
    saveFeedback(card, d, feedbackFor(card)?.rating ?? ratings[card.id]);
    const move = card.move;
    if (d === "rejected" && move && isMade(move)) changePending(pending.filter((m) => !sameMove(m, move)));
  }

  // Feedback needs a decision, so a rating given first waits in memory and is saved with the decision.
  function rate(card: SuggestionBase, n: number) {
    const fb = feedbackFor(card);
    if (fb) saveFeedback(card, fb.decision, n);
    else setRatings((all) => ({ ...all, [card.id]: n }));
  }

  /** Adds a move unless it repeats or clashes with a pending one, or the cap is reached. A tab left open past the
   *  deadline stamps it with the next gameweek, so the next load keeps it.
   *  ponytail: the clash rule also refuses the rare A → B, B → A, A → C chain (Undo first); the gw guess is one
   *  behind across two deadlines. */
  function addMove(move: PendingMove) {
    if (!state || clashes(pending, move) || serverMoves([...pending, move]).length > MAX_PENDING) return;
    changePending([...pending, { ...move, gw: moveGw(state) }]);
  }

  function markMade(card: SuggestionBase) {
    if (card.move) addMove(card.move);
  }

  function ask(card: SuggestionBase) {
    setDraft(`About ${card.ask}: `);
    chatInput.current?.focus();
  }

  const toggle = (card: SuggestionBase) => setOpen(openId === card.id ? null : card.id);
  const view = (card: SuggestionBase): CardView => {
    const fb = feedbackFor(card);
    return {
      open: openId === card.id,
      decision: fb?.decision,
      rating: fb?.rating ?? ratings[card.id],
      made: isMade(card.move),
    };
  };
  const on = { onToggle: toggle, onDecide: decide, onRate: rate, onAsk: ask, onMarkMade: markMade };

  return (
    <>
      {error ? <ErrorBox error={error} busy={busy} onRetry={retry} /> : null}
      <StatusStrip state={state} />
      <ReconsiderationBanner cards={cards} />

      <div className="flex flex-wrap items-start gap-5">
        <div className="flex min-w-0 grow-999 basis-160 flex-col gap-7">
          <section id="suggestions" aria-labelledby="sugg-h" aria-busy={busy} className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
              <h2 id="sugg-h" className="text-section font-bold tracking-[-0.01em]">
                Suggestions for Gameweek {state.gw}
              </h2>
              <p className="text-sm text-muted-foreground">
                Three ranked transfer options, a captain and a chip decision. You make the final moves in the FPL app.
              </p>
              <p role="status" className="basis-full text-meta text-ink-2">
                {status}
              </p>
            </div>
            {askGoal ? (
              <GoalQuestionBanner
                goal={goal}
                onAnswer={(g) => {
                  setGoal(g);
                  void save("goal", g);
                }}
              />
            ) : null}
            {sugg ? (
              <>
                {sugg.transfers.map((card) => (
                  <SuggestionCard key={card.id} card={card} ctl={view(card)} {...on}>
                    <TransferBody card={card} />
                  </SuggestionCard>
                ))}
                {sugg.captain ? <CaptainCard card={sugg.captain} ctl={view(sugg.captain)} {...on} /> : null}
                {sugg.chip ? <ChipCard card={sugg.chip} ctl={view(sugg.chip)} {...on} /> : null}
              </>
            ) : busy ? (
              <CardSkeletons />
            ) : null}
          </section>

          <section aria-labelledby="squad-h" className="flex flex-col gap-3.5">
            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
              <h2 id="squad-h" className="text-section font-bold tracking-[-0.01em]">
                Your squad
              </h2>
              <p className="text-sm text-muted-foreground">
                Availability from FPL news · next 5 fixtures, difficulty 1 (easy) to 5 (hard)
              </p>
            </div>
            <PendingMovesBar
              pending={pending}
              squad={state.squad}
              onUndo={(label) => changePending(pending.filter((m) => m.label !== label))}
              onAdd={addMove}
            />
            <SquadTable players={state.squad} gws={state.gws} />
            <FdrLegend />
          </section>
        </div>

        <div className="flex max-w-full min-w-0 grow basis-90 flex-col gap-5">
          <ConnectAiPanel connection={conn} onChange={changeConnection} />
          <ChatPanel
            messages={messages}
            draft={draft}
            inputRef={chatInput}
            onDraft={setDraft}
            onSend={() => {
              const text = draft.trim();
              if (!text) return;
              setDraft("");
              setMessages((all) => [
                ...all,
                { who: "user", text },
                { who: "agent", text: "Chat arrives in the next phase." },
              ]);
            }}
          />
        </div>
      </div>
    </>
  );
}
