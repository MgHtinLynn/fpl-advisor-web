// Shared shapes between the server routes, the dashboard and the browser-side LLM ranking (PLAN §6).
// The server returns the dashboard's view models directly, so components render them as-is.

// ---------- view models (originally the phase 1 sample types) ----------
export type Pos = "GK" | "DEF" | "MID" | "FWD";
export type Fdr = 1 | 2 | 3 | 4 | 5;
/** One fixture in a gameweek slot. A slot (Fixture[]) with [] is a blank, two entries are a double. */
export type Fixture = { opp: string; home: boolean; fdr: Fdr; factId?: string };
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

/** A move the manager made (or will make) in the FPL app; applied on top of the last deadline's squad. */
export type PendingMove = {
  label: string;
  out?: string;
  in?: string;
  outId?: number;
  inId?: number;
  gw?: number;
  /** Set on a "Play <chip>" move. */
  chip?: ChipName;
  /** Tenths of £m when the move was made: the buy's price and the sale's selling price, so a later price change
   *  doesn't move the bank (missing on moves stored before 17 Oct 2026: today's prices are used). */
  inCost?: number;
  outSell?: number;
};
export type Decision = "accepted" | "rejected";
export type Goal = "rank" | "rival";
/** One line of a "Why?" list. factId points into SuggestResponse.facts. */
export type Evidence = { src: string; text: string; meta: string; factId?: string };
export type Option = { name: string; meta: string; trend?: string };
/** One of several players a chat name matched ("Which Bruno do you mean?"). */
export type PlayerChoice = { id: number; name: string; club: string; pos: string };
/** A chat line. An agent line with `choices` asks which player `question` meant. */
export type Message = {
  /** A stable key for the chat list (lines saved before 18 Oct have none). Never sent to the AI. */
  id?: string;
  who: "user" | "agent";
  text: string;
  sources?: string[];
  choices?: PlayerChoice[];
  question?: string;
};

export type SuggestionBase = {
  /** Stable candidate id, e.g. "t:401>355", "roll", "c:401", "chip:bboost:play", "chip:bboost:hold". */
  id: string;
  rank?: number;
  kind: string;
  /** Used by "Ask about this": "About <ask>: ". */
  ask: string;
  /** Computed in code (chance of playing, score margin, fixture certainty), never by the LLM. */
  confidence: { label: string; value: number };
  recheck?: { at: string; why: string };
  evidence: Evidence[];
  /** What "Mark as made" adds to the pending moves; none for "save" or "hold". */
  move?: PendingMove;
  /** Rule score used for the rule-only order (higher is better). */
  score?: number;
  /** The LLM's explanation when ranked by the user's own AI; absent in rule-only mode. */
  why?: string;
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

// ---------- POST /api/manager/state ----------
export type ChipName = "wildcard" | "freehit" | "bboost" | "3xc";

export type ManagerStateRequest = { teamId: string; pending: PendingMove[] };

export type SquadPlayer = Player & {
  id: number;
  teamId: number;
  /** 1–11 starters, 12–15 bench (FPL pick position). */
  slot: number;
  /** £m. purchase = what the manager paid; sell = what FPL would give back now. */
  purchase: number;
  sell: number;
  /** FPL expected points for the next gameweek. */
  epNext: number;
  /** Season minutes; null when unknown. */
  minutes: number | null;
  /** 0–100, null when FPL has no doubt about the player. */
  chance: number | null;
  captain?: boolean;
  vice?: boolean;
  /** One slot per ManagerState.gws entry: [] blank, 2+ double. */
  fixtures: Fixture[][];
  factIds: string[];
};

export type PastGw = {
  gw: number;
  points: number;
  overallRank: number | null;
  bank: number;
  /** Names from the KG ("#id" for a player it no longer has), for History. */
  transfers: { outId: number; inId: number; inCost: number; out: string; in: string }[];
  hit: number;
  /** null before the last 5 gameweeks played: the server fetches only those picks (lib/advisor/state picksGws). */
  captainId: number | null;
  captain: string | null;
  chip: ChipName | null;
};

export type ManagerState = {
  /** The gameweek the advice is for (the next deadline). */
  gw: number;
  /** ISO time of that deadline. */
  deadline: string;
  /** The 5 gameweek numbers of the fixture columns, starting at gw. */
  gws: number[];
  /** £m, with pending moves applied. */
  bank: number;
  freeTransfers: number;
  /** Sum of selling prices (£m), with pending moves applied. */
  squadValue: number;
  /** Chips still playable in the current half of the season. */
  chipsLeft: ChipName[];
  /** A chip marked as played this gameweek (FPL allows one chip per gameweek); it is no longer in chipsLeft. */
  pendingChip?: ChipName;
  /** 15 players, pending moves applied. */
  squad: SquadPlayer[];
  past: PastGw[];
  pendingApplied: number;
};

// ---------- POST /api/suggest ----------
export type Feedback = {
  suggestionId: string;
  candidateId: string;
  /** Absent when the card was only rated (a Why? rating can come before Accept / Reject). */
  decision?: Decision;
  rating?: number;
  at: string;
};

export type SuggestRequest = {
  state: ManagerState;
  feedback: Feedback[];
  goal?: Goal;
  trigger: "initial" | "reconsideration" | "pending";
};

/** A fact the cards (and the LLM) may cite. id formats as in lib/kg.ts: "fx:71", "pl:9", "nf:3", "gw:8", plus "rule:…". */
export type Fact = { id: string; src: string; text: string; meta: string };

export type SuggestResponse = {
  gw: number;
  createdAt: string;
  facts: Fact[];
  /** Every legal candidate as a card, each list sorted by rule score (best first), except that transfers[0..2]
   *  sell 3 different players when they can. Rule-only ranking = transfers[0..2], captains[0], chips[0]. */
  cards: { transfers: TransferSuggestion[]; captains: CaptainSuggestion[]; chips: ChipSuggestion[] };
  /** Similar past gameweeks (episodic memory) — filled in phase 4; [] until then. */
  cases: { gw: number; summary: string; factIds: string[] }[];
  /** Compiled manager profile (lib/advisor/profile.ts); null when the request carried no memory. Each item is also a
   *  "pf:<key>" fact. */
  profile: { key: string; label: string; value: string; note: string }[] | null;
};

// ---------- what the dashboard stores and shows (IndexedDB "suggestions" is Suggestion[]) ----------
export type Suggestion = {
  id: string;
  gw: number;
  createdAt: string;
  trigger: SuggestRequest["trigger"];
  mode: "llm" | "rule-only";
  /** True when the user's AI answered but failed the ID/fact checks (so rule-only was used). */
  llmCheckFailed: boolean;
  transfers: TransferSuggestion[];
  captain: CaptainSuggestion;
  /** null when no chip is left in this half of the season. */
  chip: ChipSuggestion | null;
  /** Player ids in these cards plus pending moves — reconsideration watches their `changes` rows. */
  playerIds: number[];
  /** movesKey of the pending moves the cards were built for (missing on versions stored before 17 Oct 2026). */
  pendingKey?: string;
  model?: string;
};

// ---------- the user's own AI (IndexedDB "aiConnection"; never exported, never sent to our server) ----------
export type AiConnection = { provider: "gemini"; key: string; model: string };
