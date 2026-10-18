"use client";

import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { ErrorBox, post, toLoadError, type LoadError } from "@/components/app-shell/error-box";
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
import { runner, type Work } from "@/lib/dashboard/run";
import {
  afterDecision,
  canAddMove,
  cardsOf,
  currentMoves,
  feedbackFor,
  feedbackToPost,
  moveGw,
  movesKey,
  nextRun,
  playerNames,
  recheckWindow,
  rechecksFromChanges,
  rechecksOf,
  sameMove,
  serverMoves,
  statusLine,
  toSuggestion,
  upsertFeedback,
  withRechecks,
  type Recheck,
} from "@/lib/dashboard/suggestions";
import type { ToolResult } from "@/lib/advisor/tools";
import { ask as askAi } from "@/lib/llm/chat";
import { AiKeyError, AiLimitError, aiErrorText } from "@/lib/llm/client";
import { getAiConnection } from "@/lib/llm/connection";
import { rankWithLlm, ruleOnly } from "@/lib/llm/rank";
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
/** What a suggest run needs, passed explicitly so async work never reads a stale render. */
type Ctx = {
  st: ManagerState;
  conn: AiConnection | null;
  goal: Goal | null;
  pending: PendingMove[];
  feedback: Feedback[];
};

// A blocked store (private mode) only costs persistence; the dashboard still works for this visit.
const read = <T,>(key: StoreKey) => store.get<T>(key).catch(() => undefined);
const write = (key: StoreKey, value: unknown) => store.set(key, value).catch(() => {});

/** A chat line's key. randomUUID exists only in secure contexts (not on http://192.168.x.x from a phone). */
const lineId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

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
  const [refused, setRefused] = useState<{ id: string; why: string } | null>(null); // a card's refused "Mark as made"
  const [draft, setDraft] = useState("");
  const [messages, setMessages] = useState<Message[]>([]);
  const [chatBusy, setChatBusy] = useState(false);
  const chatAborter = useRef<AbortController | null>(null);
  const chatInput = useRef<HTMLInputElement>(null);
  const teamId = useRef(""); // sent only in the /api/manager/state body
  const lastResp = useRef<SuggestResponse | null>(null); // for re-ranking when the AI connection changes
  // Retry re-runs what failed: after a failed pending re-run, a fresh load would show the older stored version as is.
  const lastWork = useRef<Work | null>(null);
  const [runs] = useState(() =>
    runner({ busy: setBusy, ok: () => setError(null), fail: (e) => setError(toLoadError(e)) }),
  );

  const task = (work: Work) => {
    lastWork.current = work;
    return runs.run(work);
  };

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
    const signal = runs.signal; // this run's: read before the first await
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
    const feedback = feedbackToPost(ctx.feedback, (await read<Suggestion[]>("suggestions")) ?? []);
    const body: SuggestRequest = { state: ctx.st, feedback, goal: ctx.goal ?? undefined, trigger };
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
      const [stored, savedPending, fb, g, c, chat] = await Promise.all([
        read<Suggestion[]>("suggestions"),
        read<PendingMove[]>("pending"),
        read<Feedback[]>("feedback"),
        read<Goal>("goal"),
        getAiConnection().catch(() => null),
        read<Message[]>("chat"),
      ]);
      if (live()) setMessages(chat ?? []);
      let p = savedPending ?? [];
      let st = await fetchState(p);
      const current = currentMoves(p, st.gw);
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
      // A stored suggestion for this gameweek is shown as is (no AI call) unless reconsideration finds a change.
      const next = nextRun(latest, p, Boolean(c));
      if (next) await suggest(ctx, next.trigger, live, next.rechecks);
      else if (latest) await reconsider(latest, ctx, live);
    });

  const retry = () => void (lastWork.current ? task(lastWork.current) : load());

  const onMount = useEffectEvent(() => void load());
  useEffect(() => onMount(), []);
  // Leaving the page drops a chat answer still on its way (its save is skipped, so it can't overwrite a newer chat).
  useEffect(() => () => chatAborter.current?.abort(), []);

  function changePending(next: PendingMove[]) {
    setPending(next);
    setRefused(null); // undoing the move a card clashed with makes its move addable again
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
  const status = statusLine(busy, sugg, Boolean(conn), rankError);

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

  function saveFeedback(card: SuggestionBase, decision: Decision | undefined, rating?: number) {
    const next = upsertFeedback(
      feedback,
      { suggestionId: sugg!.id, candidateId: card.id, decision, rating, at: new Date().toISOString() },
      gwIds,
    );
    setFeedback(next);
    void save("feedback", next);
  }

  const answer = (card: SuggestionBase) => feedbackFor(feedback, gwIds, card.id);
  const isMade = (move?: PendingMove) => !!move && pending.some((m) => sameMove(m, move));

  function decide(card: SuggestionBase, d: Decision) {
    saveFeedback(card, d, answer(card)?.rating);
    const next = afterDecision(pending, card.move, d);
    if (next !== pending) changePending(next);
  }

  // A rating is saved on its own (a rating-only entry), so it survives a reload before Accept / Reject.
  const rate = (card: SuggestionBase, n: number) => saveFeedback(card, answer(card)?.decision, n);

  /** Adds a move unless it repeats or clashes with a pending one, or the cap is reached, and returns why not. A tab
   *  left open past the deadline stamps it with the next gameweek, so the next load keeps it.
   *  ponytail: the clash rule also refuses the rare A → B, B → A, A → C chain (Undo first); the gw guess is one
   *  behind across two deadlines. */
  function addMove(move: PendingMove) {
    if (!state) return "Your team is still loading.";
    const stamped = { ...move, gw: moveGw(state) };
    const why = canAddMove(pending, stamped);
    if (!why) changePending([...pending, stamped]);
    return why;
  }

  function markMade(card: SuggestionBase) {
    if (!card.move) return;
    const why = addMove(card.move);
    setRefused(why ? { id: card.id, why } : null);
  }

  /** Chat: the user's own AI answers from /api/tools (lib/llm/chat.ts). The lines stay on this device (the last 50),
   *  and the tools get the squad state without past[]. `shown` is the user's line when it differs from `question`. */
  async function sendChat(question: string, shown = question) {
    if (!conn || !state || chatBusy) return;
    const history = messages;
    const asked: Message[] = [...history, { id: lineId(), who: "user", text: shown }];
    // A tab left open past the deadline holds last gameweek's squad, which the tools refuse: reload it instead.
    if (moveGw(state) !== state.gw) {
      const note = "The deadline has passed, so your team is reloading. Ask again once it has loaded.";
      setMessages([...asked, { id: lineId(), who: "agent", text: note }]);
      void load();
      return;
    }
    setMessages(asked);
    setChatBusy(true);
    chatAborter.current?.abort();
    const ac = (chatAborter.current = new AbortController());
    let reply: Message;
    try {
      const a = await askAi({
        conn,
        state,
        history,
        question,
        signal: ac.signal,
        // A player lookup needs no squad (so it works whatever gameweek the tab holds); the record never goes.
        runTool: (name, args) =>
          post<ToolResult>("/api/tools", { name, args, state: name === "get_player" ? undefined : { ...state, past: undefined } }),
      });
      reply = { id: lineId(), who: "agent", text: a.text || "No answer came back. Try again.", sources: a.sources };
      if (a.choices) Object.assign(reply, { choices: a.choices, question });
    } catch (e) {
      if (ac.signal.aborted) return;
      const hint = e instanceof AiKeyError ? " Reconnect it under Connect your AI." : e instanceof AiLimitError ? "" : " Try again in a moment.";
      reply = { id: lineId(), who: "agent", text: `${aiErrorText(e)}.${hint}` };
    }
    if (ac.signal.aborted) return;
    const next = [...asked, reply].slice(-50);
    setMessages(next);
    setChatBusy(false);
    void save("chat", next);
  }

  function ask(card: SuggestionBase) {
    setDraft(`About ${card.ask}: `);
    // Without a key the chat input is disabled and can't take focus: send the user to the key field instead.
    (conn ? chatInput.current : document.getElementById("ai-key"))?.focus();
  }

  const toggle = (card: SuggestionBase) => setOpen(openId === card.id ? null : card.id);
  const view = (card: SuggestionBase): CardView => {
    const fb = answer(card);
    return {
      open: openId === card.id,
      decision: fb?.decision,
      rating: fb?.rating,
      made: isMade(card.move),
      refused: refused?.id === card.id ? refused.why : undefined,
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
            connected={Boolean(conn)}
            busy={chatBusy}
            onDraft={setDraft}
            onSend={() => {
              const text = draft.trim();
              if (!text) return;
              setDraft("");
              void sendChat(text);
            }}
            onChoose={(c, asked) =>
              void sendChat(`${asked.question ?? ""} (I mean ${c.name}, ${c.club} ${c.pos}, FPL id ${c.id})`.trim(), `${c.name} (${c.club})`)
            }
          />
        </div>
      </div>
    </>
  );
}
