// Phase 1 sample data from the Claude Design artboard (fictional players). Replaced by
// /api/manager/state and /api/suggest in phase 3.

export type Pos = "GK" | "DEF" | "MID" | "FWD";
export type Fdr = 1 | 2 | 3 | 4 | 5;
/** One gameweek slot: [] is a blank, two entries are a double. */
export type Fixture = { opp: string; home: boolean; fdr: Fdr };
export type Availability = "fit" | "75" | "50" | "out";

export type Player = {
  name: string;
  club: string;
  pos: Pos;
  price: number;
  /** Selling price when it differs from price (FPL keeps half of any rise). */
  sell?: number;
  status: Availability;
  statusLabel?: string;
  news?: string;
  bench?: boolean;
  pending?: boolean;
};

export type PendingMove = { label: string; out?: string; in?: string };
export type Decision = "accepted" | "rejected";
export type Goal = "rank" | "rival";
export type Evidence = { src: string; text: string; meta: string };
export type Option = { name: string; meta: string; trend?: string };
export type Message = { who: "user" | "agent"; text: string; sources?: string[] };

export type SuggestionBase = {
  id: string;
  rank?: number;
  kind: string;
  /** Used by "Ask about this": "About <ask>: ". */
  ask: string;
  confidence: { label: string; value: number };
  recheck?: { at: string; why: string };
  evidence: Evidence[];
  /** What "Mark as made" adds to the pending moves; none for "save" or "hold". */
  move?: PendingMove;
};

export type TransferSuggestion = SuggestionBase & {
  gain: string;
  gainLabel: string;
  bankAfter: number;
  ftAfter: number;
  hit: number;
} & ({ type: "transfer"; sell: Option; buy: Option } | { type: "roll"; roll: Option });

export type CaptainSuggestion = SuggestionBase & {
  captain: Option;
  vice: Option;
  points: string;
  pointsLabel: string;
};

export type ChipSuggestion = SuggestionBase & { hold: Option; play: Option; note: string };

export const money = (n: number) => `£${n.toFixed(1)}m`;
export const surname = (name: string) => name.split(" ").at(-1) ?? name;

export const STATUS = {
  gw: 8,
  deadline: "Sat 17 Oct · 17:30",
  left: "1 day 2 h left",
  bank: 2.6,
  freeTransfers: 2,
  chips: ["Wildcard", "Bench Boost", "Triple Captain", "Free Hit"],
};

export const GWS = [8, 9, 10, 11, 12];

// "OPP H|A fdr" per gameweek; "-" is a blank, "+" joins a double.
const FX: Record<string, string> = {
  ARS: "CHE H 3,BHA A 3,MUN H 3,TOT A 4,FUL H 2",
  AVL: "BOU H 2,FUL A 3,BRE H 2,CRY A 3,EVE H 2",
  BHA: "NFO A 3,ARS H 4,CRY A 3,MCI H 4,BRE A 3",
  BOU: "AVL A 3,EVE H 2,NFO A 3,-,MCI A 5",
  BRE: "CRY H 2,NEW A 4,AVL A 3,LIV H 4,BHA H 3",
  CHE: "ARS A 5,LIV H 4,NEW A 4,-,TOT A 3",
  CRY: "BRE A 3,MUN H 3,BHA H 3,AVL H 3,NFO A 3",
  EVE: "MCI A 5,BOU A 3,FUL H 2,NFO H 2,AVL A 3",
  FUL: "MUN A 4,AVL H 3,EVE A 2,MCI A 5,ARS A 5",
  LIV: "TOT H 3,CHE A 4,MCI A 5,BRE A 2,NEW H 3",
  MCI: "EVE H 2,TOT A 3,LIV H 4,BHA A 3+FUL H 2,BOU H 2",
  MUN: "FUL H 2,CRY A 3,ARS A 5,NEW H 3,CHE H 3",
  NEW: "TOT A 3,BRE H 2,CHE H 3,MUN A 3,LIV A 4",
  NFO: "BHA H 3,LIV A 4,BOU H 2,EVE A 3,CRY H 2",
  TOT: "NEW H 3,MCI H 4,BHA A 3,ARS H 4,CHE H 3",
};

export const fixtures = (club: string): Fixture[][] =>
  FX[club].split(",").map((gw) =>
    gw === "-"
      ? []
      : gw.split("+").map((f) => {
          const [opp, ha, d] = f.split(" ");
          return { opp, home: ha === "H", fdr: Number(d) as Fdr };
        }),
  );

export const SQUAD: Player[] = [
  { name: "J. Varga", club: "BRE", pos: "GK", price: 4.5, status: "fit" },
  { name: "P. Lindqvist", club: "CRY", pos: "GK", price: 4.0, status: "fit", bench: true },
  { name: "R. Castellano", club: "ARS", pos: "DEF", price: 6.5, status: "fit" },
  { name: "K. Brennan", club: "NEW", pos: "DEF", price: 5.0, status: "fit" },
  { name: "T. Hollis", club: "AVL", pos: "DEF", price: 4.5, status: "75", news: "Knock" },
  { name: "L. Ferreira-Dunn", club: "FUL", pos: "DEF", price: 4.5, status: "fit" },
  { name: "O. Quist", club: "EVE", pos: "DEF", price: 4.0, status: "fit", bench: true },
  { name: "E. Marchetti", club: "LIV", pos: "MID", price: 14.0, status: "fit" },
  { name: "N. Osei-Hart", club: "MCI", pos: "MID", price: 10.5, status: "fit" },
  { name: "R. Calder", club: "CHE", pos: "MID", price: 7.5, sell: 7.2, status: "50", news: "Hamstring" },
  { name: "F. Duval", club: "BHA", pos: "MID", price: 6.5, status: "fit" },
  { name: "I. Petrak", club: "BOU", pos: "MID", price: 5.0, status: "fit", bench: true },
  { name: "H. Strand", club: "TOT", pos: "FWD", price: 9.0, status: "fit" },
  { name: "B. Aldana", club: "NFO", pos: "FWD", price: 7.0, status: "out", statusLabel: "Suspended", news: "Suspended until 24 Oct" },
  { name: "C. Rourke", club: "MUN", pos: "FWD", price: 5.5, status: "fit", bench: true },
];

/** Players outside the squad, for the add-move form (filtered to the same position). */
export const CANDIDATES: Player[] = [
  { name: "D. Okonkwo", club: "MUN", pos: "GK", price: 5.0, status: "fit" },
  { name: "S. Brandt", club: "FUL", pos: "GK", price: 4.5, status: "fit" },
  { name: "G. Lowry", club: "LIV", pos: "DEF", price: 5.5, status: "fit" },
  { name: "A. Sorensen", club: "TOT", pos: "DEF", price: 4.5, status: "fit" },
  { name: "M. Haldane", club: "AVL", pos: "MID", price: 7.0, status: "fit" },
  { name: "J. Whitlock", club: "NEW", pos: "MID", price: 6.0, status: "fit" },
  { name: "S. Delacroix", club: "BHA", pos: "FWD", price: 7.5, status: "fit" },
  { name: "T. Abara", club: "EVE", pos: "FWD", price: 6.0, status: "fit" },
];

export const TRANSFERS: TransferSuggestion[] = [
  {
    id: "1",
    rank: 1,
    kind: "Transfer",
    ask: "suggestion #1",
    type: "transfer",
    recheck: { at: "Fri 15:00", why: "Updated because R. Calder now has a 50% chance of playing." },
    sell: { name: "R. Calder", meta: "CHE · Midfielder · sell for £7.2m", trend: "likely to fall tonight (estimate)" },
    buy: { name: "M. Haldane", meta: "AVL · Midfielder · £7.0m", trend: "rising (estimate)" },
    gain: "+4.1",
    gainLabel: "estimated points over next 3 GWs",
    bankAfter: 2.8,
    ftAfter: 1,
    hit: 0,
    confidence: { label: "Medium", value: 0.68 },
    move: { label: "Calder → Haldane", out: "R. Calder", in: "M. Haldane" },
    evidence: [
      {
        src: "News",
        text: "R. Calder: “Hamstring injury – 50% chance of playing”",
        meta: "FPL status · changed Fri 15:00 (was 75% on Tue) · injury type by rule extractor, confidence 0.95",
      },
      {
        src: "Fixtures",
        text: "Haldane next 3: BOU (H) 2 · FUL (A) 3 · BRE (H) 2. Calder next 3: ARS (A) 5 · LIV (H) 4 · NEW (A) 4.",
        meta: "Knowledge graph · player → team → fixtures",
      },
      { src: "Exp. points", text: "Haldane 5.6 vs Calder 2.1 next gameweek.", meta: "FPL ep_next" },
      {
        src: "Your history",
        text: "Gameweek 4 was similar: injured midfielder, 2 free transfers. You sold early and gained 6 points over 3 gameweeks.",
        meta: "Episodic memory · stored on this device",
      },
      {
        src: "Price",
        text: "Bought at £7.0m, now £7.5m, so you get £7.2m (half of the rise). Likely to fall tonight.",
        meta: "Selling-price rule · trend is an estimate (low confidence)",
      },
    ],
  },
  {
    id: "2",
    rank: 2,
    kind: "Transfer",
    ask: "suggestion #2",
    type: "transfer",
    sell: { name: "B. Aldana", meta: "NFO · Forward · sell for £7.0m", trend: "stable (estimate)" },
    buy: { name: "S. Delacroix", meta: "BHA · Forward · £7.5m", trend: "stable (estimate)" },
    gain: "+2.7",
    gainLabel: "estimated points over next 3 GWs",
    bankAfter: 2.1,
    ftAfter: 1,
    hit: 0,
    confidence: { label: "Low", value: 0.38 },
    move: { label: "Aldana → Delacroix", out: "B. Aldana", in: "S. Delacroix" },
    evidence: [
      {
        src: "News",
        text: "B. Aldana: “Suspended until 24 Oct”. Misses 1 match, back for Gameweek 9.",
        meta: "Rule extractor · confidence 0.95",
      },
      { src: "Fixtures", text: "Delacroix next 3: NFO (A) 3 · ARS (H) 4 · CRY (A) 3.", meta: "Knowledge graph" },
      {
        src: "Exp. points",
        text: "Delacroix 4.8 vs Aldana 0 this gameweek, but Aldana returns next week.",
        meta: "FPL ep_next",
      },
      {
        src: "Your profile",
        text: "You usually keep suspended players (4 of 5 times). This option goes against your habit.",
        meta: "Compiled profile · stored on this device",
      },
    ],
  },
  {
    id: "3",
    rank: 3,
    kind: "Save transfer",
    ask: "suggestion #3",
    type: "roll",
    roll: { name: "Save the transfer", meta: "Make no change and carry 3 free transfers into Gameweek 9." },
    gain: "+0.0",
    gainLabel: "this gameweek, keeps options open",
    bankAfter: 2.6,
    ftAfter: 2,
    hit: 0,
    confidence: { label: "Medium", value: 0.55 },
    evidence: [
      {
        src: "News timing",
        text: "Calder may be declared fit after Friday’s press conference. Waiting avoids a move you might regret.",
        meta: "Availability can change before the deadline",
      },
      { src: "FPL rules", text: "You have 2 free transfers. Saving one gives you 3 next week.", meta: "Game rules" },
      { src: "Your history", text: "You saved transfers in Gameweeks 2 and 5.", meta: "Episodic memory · stored on this device" },
    ],
  },
];

export const CAPTAIN: CaptainSuggestion = {
  id: "captain",
  kind: "Captain",
  ask: "the captain suggestion",
  captain: { name: "E. Marchetti", meta: "LIV · Midfielder · TOT (H) 3" },
  vice: { name: "N. Osei-Hart", meta: "MCI · Midfielder · EVE (H) 2" },
  points: "12.4",
  pointsLabel: "estimated points as captain in Gameweek 8 (doubled)",
  confidence: { label: "Medium", value: 0.62 },
  move: { label: "Captain: Marchetti" },
  evidence: [
    { src: "Exp. points", text: "Marchetti 6.2 vs Osei-Hart 5.4 next gameweek.", meta: "FPL ep_next" },
    {
      src: "Fixtures",
      text: "Marchetti: TOT (H) 3. Osei-Hart: EVE (H) 2, an easier match, so he is a close second.",
      meta: "Knowledge graph · player → team → fixtures",
    },
    {
      src: "Your history",
      text: "You captained Marchetti in 5 of 7 gameweeks. He outscored your other picks in 4 of them.",
      meta: "Episodic memory · stored on this device",
    },
  ],
};

export const CHIP: ChipSuggestion = {
  id: "chip",
  kind: "Chip",
  ask: "the chip suggestion",
  hold: {
    name: "Hold Bench Boost",
    meta: "Wait for a double gameweek. None of your bench players has one scheduled yet.",
  },
  play: { name: "Play now", meta: "Your bench would add about 6.1 points in Gameweek 8." },
  note: "First-half chips expire at the Gameweek 19 deadline.",
  confidence: { label: "Medium", value: 0.57 },
  evidence: [
    {
      src: "Fixtures",
      text: "Only MCI has a double so far (Gameweek 11). Your bench plays for CRY, EVE, BOU and MUN, and BOU has no match in Gameweek 11.",
      meta: "Knowledge graph · team → fixtures",
    },
    { src: "Exp. points", text: "Your four bench players sum to 6.1 next gameweek.", meta: "FPL ep_next" },
    {
      src: "FPL rules",
      text: "Each first-half chip must be played by the Gameweek 19 deadline, or it is lost.",
      meta: "Game rules",
    },
  ],
};

export const MESSAGES: Message[] = [
  {
    who: "agent",
    text: "Gameweek 8 suggestions are ready. Suggestion #1 changed at 15:00 because R. Calder’s status moved to 50% chance of playing.",
    sources: ["News · Fri 15:00"],
  },
  { who: "user", text: "What if I keep Calder and put him on the bench?" },
  {
    who: "agent",
    text: "Keeping him costs nothing today, but his price will probably fall tonight and his next three fixtures are hard (ARS away, LIV at home, NEW away). On the bench he scores 0 for you. In Gameweek 4 you had a similar case and sold early, which gained 6 points over three gameweeks.",
    sources: ["Fixtures", "Price trend", "Your history · GW4"],
  },
  { who: "user", text: "Is Bruno a better buy than Haldane?" },
];

/** Entity linking: get_player found several matches (PLAN §6 `choices` event). */
export const CHOICES = {
  question: "Which Bruno do you mean?",
  players: [
    {
      label: "Bruno Okafor (MUN)",
      reply:
        "Bruno Okafor (MUN, midfielder, £8.0m) is fit. His next 3 fixtures are FUL (H) 2 · CRY (A) 3 · ARS (A) 5. Haldane’s are BOU (H) 2 · FUL (A) 3 · BRE (H) 2, so Haldane has the easier run and costs £1.0m less.",
      sources: ["Players", "Fixtures"],
    },
    {
      label: "Bruno Teixeira (NEW)",
      reply:
        "Bruno Teixeira (NEW, midfielder, £6.5m) has a 75% chance of playing (knock). His next 3 fixtures are TOT (A) 3 · BRE (H) 2 · CHE (H) 3, a little harder than Haldane’s BOU (H) 2 · FUL (A) 3 · BRE (H) 2.",
      sources: ["Players", "Availability", "Fixtures"],
    },
  ],
};

export const CHECKING_REPLY: Message = {
  who: "agent",
  text: "Checking live data… (prototype: the real answer comes from the advisor API)",
};
