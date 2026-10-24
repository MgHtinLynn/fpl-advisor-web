// Rule-only body of POST /api/suggest (ARCHITECTURE §3.5 steps 2 and 4): candidates become the
// dashboard's cards, plus every fact a card cites. Pure and LLM-free. The posted state carries no
// manager identifier and nothing here adds one.
import type {
  CaptainSuggestion,
  ChipName,
  ChipSuggestion,
  Evidence,
  Fact,
  Feedback,
  Fixture,
  Pos,
  SuggestResponse,
  TransferSuggestion,
} from "../contracts";
import { availability, defence, setPieces, type Kg } from "../kg";
import {
  avail,
  availOf,
  captains,
  chips,
  comeback,
  context,
  REGULAR,
  RELATIVE_FDR,
  shrunkEp,
  slotsOf,
  transfers,
  type AdvisorPlayer,
  type AdvisorState,
} from "./candidates";
import { CHIP_NAMES, CHIP_RULES } from "./chips";
import { confidence, scoreMargin } from "./confidence";
import { similarCases } from "./episodes";
import { compileProfile, type PastIn } from "./profile";

/** What the browser remembers (its FPL record and answers), for the cases and the profile. Absent = no memory, the
 *  replay's --no-cases-profile run. */
export type Memory = { past: PastIn[]; feedback: Feedback[] };

type Shown = Pick<AdvisorPlayer, "id" | "name" | "club" | "pos" | "price" | "epNext" | "minutes" | "chance" | "status" | "statusLabel">;

const POS_NAME: Record<Pos, string> = { GK: "Goalkeeper", DEF: "Defender", MID: "Midfielder", FWD: "Forward" };
const CHIP_SRC: Record<ChipName, string> = { wildcard: "Squad", freehit: "Blanks", bboost: "Bench", "3xc": "Captain" };
const RULES = {
  "rule:sell-on":
    "Selling price is the purchase price plus half of any rise, rounded down to £0.1m; a fall is passed on in full.",
  "rule:three-per-club": "A squad may hold at most 3 players from one club.",
  "rule:hit": "Each transfer beyond the free transfers costs 4 points. An unused free transfer carries over, up to 5.",
  "rule:chip-window":
    "Each chip can be played once per half: Gameweeks 1–19 (Wildcard and Free Hit from Gameweek 2) and 20–38. A first-half chip not played by the Gameweek 19 deadline is lost.",
};
const EST_META = `FPL ep_next (its chance of playing counts for next gameweek only), shrunk toward the position average for players with few minutes, × fixture difficulty${RELATIVE_FDR ? " relative to the club's last 4 matches" : ""} (our estimate)`;
const RA_META = "FPL gameweek stats (starts, points, xGC, defensive contributions) · last 8 finished gameweeks";
const OW_META = "FPL selected by percent · hourly collector";
const SP_META = "FPL set-piece order · hourly collector";
const PF_META = "Compiled from your FPL record and your answers on this device";
const EP_META = "Your FPL record · the past gameweeks most like this one (episodic memory)";
const FX_META = "Knowledge graph · player → team → fixtures";

const money = (n: number) => `£${n.toFixed(1)}m`;
const signed = (n: number) => `${n >= 0 ? "+" : ""}${n.toFixed(1)}`;
const round2 = (n: number) => Math.round(n * 100) / 100;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-10-24" → "24 Oct", like FPL's news (not toLocaleDateString: ICU builds differ, en-GB gives "Sept"). */
const day = (date: string) => `${Number(date.slice(8, 10))} ${MONTHS[Number(date.slice(5, 7)) - 1]}`;
const fmtSlot = (slot: Fixture[] = []) =>
  slot.length ? slot.map((f) => `${f.opp} (${f.home ? "H" : "A"}) ${f.fdr}`).join(" + ") : "no match";
const fmtSlots = (slots: Fixture[][], n: number) => slots.slice(0, n).map(fmtSlot).join(" · ") || "no fixtures";
const blanks = (slots: Fixture[][], n: number) => slots.slice(0, n).filter((s) => s.length === 0).length;
const statusText = (p: Shown) =>
  !availOf(p) ? (p.statusLabel ?? "out") : p.chance == null ? "available" : `${p.chance}% chance of playing`;
const ev = (src: string, text: string, meta: string, factId?: string): Evidence =>
  factId ? { src, text, meta, factId } : { src, text, meta };
const top2 = (scores: number[]) => {
  const s = [...scores].sort((a, b) => b - a);
  return [s[0] ?? 0, s[1] ?? 0] as const;
};
const byScore = (a: { score?: number }, b: { score?: number }) => (b.score ?? 0) - (a.score ?? 0);

export function suggest(kg: Kg, state: AdvisorState, createdAt: string, memory?: Memory): SuggestResponse {
  const ctx = context(kg, state);
  const { gw, freeTransfers: ft, pendingChip } = state;
  // Like lib/advisor/state freeTransfers(): a Wildcard or Free Hit week's transfers are free and the FTs stay as they
  // are (no +1), so next gameweek's count is the same whatever is done.
  const freeWeek = pendingChip === "wildcard" || pendingChip === "freehit";
  const ftRoll = freeWeek ? ft : Math.min(ft + 1, 5);

  // Facts are registered as cards cite them, plus the profile and past cases, so `facts` holds exactly what the cards
  // (and the LLM) may cite.
  const facts = new Map<string, Fact>();
  const add = (id: string, src: string, text: string, meta: string) => {
    if (!facts.has(id)) facts.set(id, { id, src, text, meta });
    return id;
  };
  const rule = (id: keyof typeof RULES) => add(id, "FPL rules", RULES[id], "Game rules · bootstrap-static, checked 16 Oct 2026");
  const player = (p: Shown) => {
    const k = kg.players.get(p.id);
    const season = k?.total_points == null ? "" : `${plural(k.total_points, "point")} this season; `;
    const form = k?.form == null ? "" : `form ${k.form.toFixed(1)}; `;
    return add(
      `pl:${p.id}`,
      "FPL",
      `${p.name} (${p.club}, ${POS_NAME[p.pos]}): ${statusText(p)}; ${p.minutes == null ? "" : `${p.minutes} minutes played; `}${season}${form}expected points next gameweek ${p.epNext.toFixed(1)} (FPL); price ${money(p.price)}.`,
      "FPL player data · hourly collector",
    );
  };
  const news = (p: Shown) => {
    const nf = availability(kg, p.id)?.newsFact;
    if (!nf) return [];
    const text = `${p.name}: “${nf.source_text}”`;
    const meta = `${nf.method === "rule" ? `Rule extractor · ${nf.kind}` : "Not parsed by the rules"}${nf.expected_return ? ` · expected back ${nf.expected_return}` : ""}`;
    const id = add(nf.fact, "News", text, meta);
    // An out player with a return date counts again from the first deadline after it (candidates.ts comeback).
    const back = comeback(ctx, p);
    if (!back) return [ev("News", text, meta, id)];
    const missed = back.slot > 1 ? `GW${gw}–${gw + back.slot - 1}` : `GW${gw}`;
    return [
      ev("News", text, meta, id),
      ev(
        "Return",
        `Expected back ${day(back.date)} (news) — misses ${missed}, counts from GW${gw + back.slot} at about ${back.ep.toFixed(1)} a match.`,
        "Points per appearance over the last 8 finished gameweeks, shrunk toward the position average (our estimate)",
        id,
      ),
    ];
  };
  // "Played 5 of the last 8": how often the player gets on the pitch, which ep_next alone hides.
  const games = (p: Shown, src: string) => {
    const r = kg.recent.get(p.id);
    if (!r) return [];
    const d = defence(kg, p.id);
    const text = `${p.name} played ${r.apps} of the last ${plural(r.n_gws, "gameweek")} (${plural(r.starts, "start")}), ${plural(r.points, "point")}${d.length ? `; ${d.join(", ")}` : ""}.`;
    return [ev(src, text, RA_META, add(r.fact, "FPL", text, RA_META))];
  };
  // "Saka is first choice for penalties": points that ep_next spreads thin, so worth saying.
  const setPiece = (p: Shown) => {
    const sp = setPieces(kg, p.id);
    if (!sp.length) return [];
    const text = `${p.name} is first choice for ${sp.join(" and ")}.`;
    return [ev("Set pieces", text, SP_META, add(`sp:${p.id}`, "FPL", text, SP_META))];
  };
  // Ownership is what the manager's goal weighs: "rank" favours widely owned picks, "rival" a differential.
  const owned = (p: Shown) => {
    const pct = kg.players.get(p.id)?.selected_pct;
    if (pct == null) return [];
    const text = `${p.name} is owned by ${pct}% of FPL managers.`;
    return [ev("Ownership", text, OW_META, add(`ow:${p.id}`, "FPL", text, OW_META))];
  };
  // FPL's ep_next for a player with few minutes rests on a small sample; say what the estimate used instead (only when it was lowered).
  const sample = (p: Shown) => {
    const prior = ctx.prior[p.pos];
    const ep = shrunkEp(p.epNext, p.minutes, prior);
    if (p.minutes == null || p.minutes >= REGULAR || ep >= p.epNext) return [];
    const text = `${p.name} has played only ${plural(p.minutes, "minute")}, so FPL's ${p.epNext.toFixed(1)} is treated as about ${ep.toFixed(1)} (position average ${prior.toFixed(1)}).`;
    return [ev("Sample size", text, `Position average = median ep_next of available ${POS_NAME[p.pos].toLowerCase()}s with ${REGULAR}+ minutes`, player(p))];
  };
  const fixture = (teamId: number, factId: string | undefined) => {
    const f = factId ? kg.fixturesByTeam.get(teamId)?.find((x) => `fx:${x.id}` === factId) : undefined;
    if (!f || !factId) return undefined;
    const home = kg.teams.get(f.home_id ?? 0)?.short_name ?? "?";
    const away = kg.teams.get(f.away_id ?? 0)?.short_name ?? "?";
    return add(
      factId,
      "Fixtures",
      `Gameweek ${f.gw}: ${home} v ${away}.`,
      `Difficulty ${f.home_difficulty} for ${home}, ${f.away_difficulty} for ${away}${f.kickoff ? ` · kickoff ${f.kickoff}` : ""}`,
    );
  };

  // ---------- transfers + roll ----------
  const tc = transfers(ctx);
  const [tTop, tSecond] = top2([...tc.map((c) => c.gain), 0]); // 0 = the roll
  const transferCards: TransferSuggestion[] = tc.map((c) => {
    const { out } = c;
    const buyTeam = c.buy.team_id ?? 0;
    // Eligible buys are never out; statusText reads their chance.
    const buy: Shown = {
      id: c.buy.id,
      name: c.buy.web_name ?? `#${c.buy.id}`,
      club: kg.teams.get(buyTeam)?.short_name ?? "?",
      pos: out.pos,
      price: (c.buy.now_cost ?? 0) / 10,
      epNext: c.buy.ep_next ?? 0,
      minutes: c.buy.minutes ?? null,
      chance: c.buy.chance_next,
      status: "fit",
    };
    const inSlots = slotsOf(ctx, buyTeam);
    const label = `${out.name} → ${buy.name}`;
    return {
      id: `t:${out.id}>${buy.id}`,
      kind: "Transfer",
      ask: `the transfer ${label}`,
      type: "transfer",
      sell: { name: out.name, meta: `${out.club} · ${POS_NAME[out.pos]} · sell for ${money(out.sell)}` },
      buy: { name: buy.name, meta: `${buy.club} · ${POS_NAME[buy.pos]} · ${money(buy.price)}` },
      gain: signed(c.gain),
      gainLabel: "estimated points over next 3 GWs",
      bankAfter: c.bankAfter,
      ftAfter: freeWeek ? ftRoll : Math.min(Math.max(ft - 1, 0) + 1, 5), // next gameweek's, like the roll card
      hit: c.hit,
      score: round2(c.gain),
      confidence: confidence({
        chance: avail(false, buy.chance),
        margin: scoreMargin(c.gain, tTop, tSecond),
        blanks: blanks(inSlots, 3),
        minutes: buy.minutes,
      }),
      move: {
        label,
        out: out.name,
        in: buy.name,
        outId: out.id,
        inId: buy.id,
        gw,
        inCost: c.buy.now_cost ?? undefined,
        outSell: Math.round(out.sell * 10),
      },
      evidence: [
        ev(
          "Exp. points",
          `${buy.name} ${c.estIn.toFixed(1)} vs ${out.name} ${c.estOut.toFixed(1)} over the next 3 GWs${c.hit ? ", minus a 4-point hit" : ""}${c.replaces ? `; ${out.name} is on your bench, so ${buy.name} would start instead of ${c.replaces.name} (${c.replaces.est.toFixed(1)})` : ""}.`,
          EST_META,
          player(buy),
        ),
        ...sample(buy),
        ...games(buy, "Games"),
        ...owned(buy),
        ...setPiece(buy),
        ev("Availability", `${out.name}: ${statusText(out)}.`, "FPL status", player(out)),
        ...news(out),
        ...games(out, "Games (sold)"),
        ev(
          "Fixtures",
          `${buy.name} next 3: ${fmtSlots(inSlots, 3)}. ${out.name} next 3: ${fmtSlots(slotsOf(ctx, out.teamId), 3)}.`,
          FX_META,
          fixture(buyTeam, inSlots.slice(0, 3).flat()[0]?.factId),
        ),
        ev(
          "Price",
          out.sell === out.price
            ? `${out.name} sells for ${money(out.sell)}.`
            : `${out.name}: bought at ${money(out.purchase)}, now ${money(out.price)}, so you get ${money(out.sell)}.`,
          "Selling-price rule",
          rule("rule:sell-on"),
        ),
        ev(
          "FPL rules",
          c.hit
            ? "You have no free transfers, so this move costs 4 points."
            : freeWeek
              ? `Free in your ${CHIP_NAMES[pendingChip]} week, so you keep your ${plural(ft, "free transfer")}.`
              : ft === 1
                ? "Uses your free transfer."
                : `Uses 1 of your ${ft} free transfers.`,
          "Game rules",
          rule("rule:hit"),
        ),
        ...(c.clubAfter === 3
          ? [ev("Club limit", `${buy.club} reaches the limit of 3 players after this move.`, "Game rules", rule("rule:three-per-club"))]
          : []),
      ],
    };
  });

  const bestMove = transferCards[0];
  transferCards.push({
    id: "roll",
    kind: "Save transfer",
    ask: "saving the transfer",
    type: "roll",
    roll: {
      name: "Save the transfer",
      meta:
        ft >= 5 && !freeWeek
          ? "Make no change. You already hold the maximum of 5 free transfers, so one is lost."
          : `Make no change and carry ${plural(ftRoll, "free transfer")} into Gameweek ${gw + 1}.`,
    },
    gain: signed(0),
    gainLabel: "this gameweek, keeps options open",
    bankAfter: state.bank,
    ftAfter: ftRoll,
    hit: 0,
    score: 0,
    confidence: confidence({ chance: 1, margin: scoreMargin(0, tTop, tSecond) }),
    evidence: [
      ev(
        "FPL rules",
        `You have ${plural(ft, "free transfer")}; with no transfer this week you have ${ftRoll} next gameweek (5 at most).`,
        "Game rules",
        rule("rule:hit"),
      ),
      ...(bestMove?.move
        ? [ev("Best move", `The best transfer found, ${bestMove.move.label}, is worth ${bestMove.gain} over the next 3 GWs.`, "Rule score")]
        : []),
    ],
  });
  transferCards.sort(byScore);
  // Rule-only shows the first 3: make them sell 3 different players and buy 3 different ones (the roll moves
  // nobody); the rest keep score order.
  const top3: TransferSuggestion[] = [];
  for (const c of transferCards) {
    if (top3.length === 3) break;
    if (!top3.some((t) => t.move?.outId != null && (t.move.outId === c.move?.outId || t.move.inId === c.move?.inId))) {
      top3.push(c);
    }
  }
  const ranked = [...top3, ...transferCards.filter((c) => !top3.includes(c))];
  ranked.forEach((c, i) => {
    c.rank = i + 1;
  });

  // ---------- captain ----------
  const caps = captains(ctx);
  const [cTop, cSecond] = top2(caps.map((c) => c.est));
  const option = (p: AdvisorPlayer) => ({
    name: p.name,
    meta: `${p.club} · ${POS_NAME[p.pos]} · ${fmtSlot(slotsOf(ctx, p.teamId)[0])}`,
  });
  const captainCards: CaptainSuggestion[] = caps.slice(0, 5).map(({ p, est }, k) => {
    const vice = caps[k === 0 ? 1 : 0]; // the best other starter
    const slot = slotsOf(ctx, p.teamId)[0] ?? [];
    return {
      id: `c:${p.id}`,
      kind: "Captain",
      ask: `captaining ${p.name}`,
      captain: option(p),
      vice: vice ? option(vice.p) : { name: "No other starter available", meta: "" },
      points: (2 * est).toFixed(1),
      pointsLabel: `estimated points as captain in Gameweek ${gw} (doubled)`,
      score: round2(est),
      confidence: confidence({
        chance: availOf(p),
        margin: scoreMargin(est, cTop, cSecond),
        blanks: slot.length ? 0 : 1,
        minutes: p.minutes,
      }),
      move: { label: `Captain: ${p.name}`, gw },
      evidence: [
        ev(
          "Exp. points",
          `${p.name} ${est.toFixed(1)}${vice ? ` vs ${vice.p.name} ${vice.est.toFixed(1)}` : ""} in Gameweek ${gw}.`,
          EST_META,
          player(p),
        ),
        ...sample(p),
        ...games(p, "Games"),
        ...owned(p),
        ...setPiece(p),
        ev(
          "Fixtures",
          `${p.name}: ${fmtSlot(slot)}.${slot.length > 1 ? " Two matches this gameweek." : ""}`,
          FX_META,
          fixture(p.teamId, slot[0]?.factId),
        ),
        ...(vice ? [ev("Vice", `${vice.p.name}: ${statusText(vice.p)}, the best other starter.`, "FPL status", player(vice.p))] : []),
        ...news(p),
      ],
    };
  });

  // ---------- chips ----------
  const { halfEnd, double, candidates } = chips(ctx);
  const doubleText = double
    ? `Next double gameweek: Gameweek ${double.gw} (${kg.teams.get(double.teamId)?.short_name ?? "?"}).`
    : `No double gameweek is scheduled before Gameweek ${halfEnd} yet.`;
  const note = [gw >= 16 && gw <= 19 ? "First-half chips expire at the Gameweek 19 deadline." : "", doubleText].filter(Boolean).join(" ");

  const chipCards: ChipSuggestion[] = candidates.map(({ chip, play, lastChance, now, later }) => {
    const name = CHIP_NAMES[chip];
    // Bench Boost and Triple Captain score points from the players listed; Free Hit and Wildcard list problems.
    const scoring = chip === "bboost" || chip === "3xc";
    const unit = (v: number) =>
      chip === "wildcard"
        ? `${plural(v, "player")} to fix`
        : chip === "freehit"
          ? `${plural(v, "starter")} without a match`
          : `${v.toFixed(1)} points`;
    const names = now.players.map((p) => p.name).join(", ");
    const n = now.players.length;
    const playText = {
      bboost: `Your bench (${names}) would add about ${unit(now.value)} in Gameweek ${gw}.`,
      "3xc": n ? `${names} as triple captain would add about ${unit(now.value)} in Gameweek ${gw}.` : `No starter is expected to score in Gameweek ${gw}.`,
      freehit: n ? `${names} ${n === 1 ? "has" : "have"} no match in Gameweek ${gw}.` : `All your starters play in Gameweek ${gw}.`,
      wildcard: n
        ? `${names}: out, or difficulty 4–5 in 2 of the next 4 gameweeks.`
        : "No squad player is out or facing a hard run of fixtures.",
    }[chip];
    const holdText = lastChance
      ? gw === halfEnd
        ? `Holding loses the chip: Gameweek ${gw} is the last deadline before it expires.`
        : `Holding loses a chip: ${plural(state.chipsLeft.length, "chip")} left for ${plural(halfEnd - gw + 1, "deadline")}, and only one can be played per gameweek.`
      : later && later.value > now.value
        ? `Gameweek ${later.gw} looks better: ${unit(later.value)} vs ${unit(now.value)} now.`
        : play // the alternative on a play card
          ? later
            ? `Later is worse: Gameweek ${later.gw}, the best of them, has ${unit(later.value)} vs ${unit(now.value)} now.`
            : "No later gameweek of this half is in the data yet."
          : `Not worth playing yet: ${unit(now.value)} now.`;
    const laterValue = later?.value ?? 0;
    const involved = scoring ? now.players : [];
    // Triple Captain's one player, or the Bench Boost bench player with the fewest minutes.
    const minutes = involved.flatMap((p) => (p.minutes == null ? [] : [p.minutes]));
    const [start] = CHIP_RULES[chip].find(([, to]) => gw <= to) ?? [1];
    return {
      id: `chip:${chip}:${play ? "play" : "hold"}`,
      kind: "Chip",
      ask: `${play ? "playing" : "holding"} ${name}`,
      hold: { name: `Hold ${name}`, meta: holdText },
      play: { name: `Play ${name} now`, meta: playText },
      note,
      // Play cards first; within each group, the play-vs-hold advantage (relative, −1..1).
      score: round2((play ? 1 : 0) + (now.value - laterValue) / Math.max(now.value, laterValue, 1)),
      // Margin here is play vs hold in the chip's own unit: chips of different kinds don't compete.
      confidence: confidence({
        chance: involved.length ? involved.reduce((s, p) => s + availOf(p), 0) / involved.length : 1,
        margin: Math.abs(now.value - laterValue),
        minutes: minutes.length ? Math.min(...minutes) : null,
      }),
      move: play ? { label: `Play ${name}`, gw, chip } : undefined,
      evidence: [
        ev(CHIP_SRC[chip], playText, scoring ? EST_META : "FPL status · knowledge graph · team → fixtures", now.players[0] && player(now.players[0])),
        ev(
          "FPL rules",
          `${name} can be played once in Gameweeks ${start}–${halfEnd}; ${plural(halfEnd - gw + 1, "deadline")} left, including this one.`,
          "Game rules",
          rule("rule:chip-window"),
        ),
        ev("Doubles", doubleText, "Knowledge graph · team → fixtures", double ? fixture(double.teamId, double.factId) : undefined),
      ],
    };
  });

  // The profile is for the AI's reasons only (it never changes the rule order); its items are facts it may cite.
  const profile = memory ? compileProfile(memory.past, memory.feedback) : null;
  for (const p of profile ?? []) add(`pf:${p.key}`, "Profile", `${p.label}: ${p.value}. ${p.note}`, PF_META);
  // The nearest past gameweeks, for the AI; the rule-order top card shows the nearest one.
  const cases = memory ? similarCases(memory.past, state) : [];
  for (const c of cases) add(`ep:${c.gw}`, "Your past", c.summary, EP_META);
  if (cases[0] && ranked[0]) {
    ranked[0].evidence.push(ev("Your past", `Most like this week: ${cases[0].summary}`, EP_META, `ep:${cases[0].gw}`));
  }

  return {
    gw,
    createdAt,
    facts: [...facts.values()],
    cards: { transfers: ranked, captains: captainCards, chips: chipCards.sort(byScore) },
    cases,
    profile,
  };
}
