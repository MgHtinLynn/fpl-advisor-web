// Phase 1 sample data from the History artboard (fictional players). Phase 4 replaces it
// with IndexedDB suggestions/feedback and outcomes from player_gw_stats.

export type Decision = "accepted" | "rejected" | "ignored";

export type Entry = {
  gw: number;
  rank?: number;
  kind: "transfer" | "save" | "captain";
  title: string;
  sub: string;
  confidence: string;
  decision: Decision;
  /** Points vs no transfer (or vs your captain) after 1 and 3 GWs; null = "—" or pending. */
  after1: number | null;
  after3: number | null;
  /** Gameweeks left before after3 is known. */
  left?: number;
  rechecked?: boolean;
};

export const SAMPLE_ENTRIES: Entry[] = [
  { gw: 7, rank: 1, kind: "transfer", title: "J. Pell → F. Duval", sub: "EVE → BHA · Midfielder", confidence: "High 0.72", decision: "accepted", after1: 3, after3: null, left: 2 },
  { gw: 7, rank: 2, kind: "save", title: "Save the transfer", sub: "Carry 2 free transfers", confidence: "Medium 0.51", decision: "ignored", after1: null, after3: null },
  { gw: 7, kind: "captain", title: "C: H. Strand", sub: "Captain · vs your pick, R. Calder", confidence: "Medium 0.64", decision: "ignored", after1: 4, after3: null },
  { gw: 6, rank: 1, kind: "transfer", title: "A. Ruiz → H. Strand", sub: "MUN → TOT · Forward", confidence: "Medium 0.66", decision: "accepted", after1: 5, after3: null, left: 1, rechecked: true },
  { gw: 6, kind: "captain", title: "C: E. Marchetti", sub: "Captain · vs your pick, R. Calder", confidence: "Low 0.47", decision: "rejected", after1: -2, after3: null },
  { gw: 5, rank: 1, kind: "transfer", title: "C. Rourke → D. Okoro-Lane", sub: "MUN → NEW · Forward", confidence: "Low 0.41", decision: "rejected", after1: -2, after3: 1 },
  { gw: 5, rank: 2, kind: "save", title: "Save the transfer", sub: "Carry 2 free transfers", confidence: "Medium 0.58", decision: "accepted", after1: null, after3: null },
  { gw: 4, rank: 1, kind: "transfer", title: "P. Novak → R. Calder", sub: "CRY → CHE · Midfielder · Novak injured", confidence: "High 0.70", decision: "accepted", after1: 2, after3: 6, rechecked: true },
  { gw: 3, rank: 1, kind: "transfer", title: "B. Aldana → S. Delacroix", sub: "NFO → BHA · Forward · Aldana suspended", confidence: "Low 0.36", decision: "rejected", after1: -1, after3: 0 },
  { gw: 2, rank: 1, kind: "save", title: "Save the transfer", sub: "Carry 2 free transfers", confidence: "Medium 0.62", decision: "accepted", after1: null, after3: null },
  { gw: 2, rank: 2, kind: "transfer", title: "O. Quist → K. Brennan", sub: "EVE → NEW · Defender", confidence: "Low 0.44", decision: "ignored", after1: 1, after3: 3 },
];

export const SAMPLE_PROFILE = [
  { label: "Points hits", value: "1 in 7 GWs", note: "You rarely pay −4 for an extra transfer, so options that need a hit rank lower." },
  { label: "Suspended players", value: "keep 4 of 5", note: "You usually wait for a suspended player to return instead of selling." },
  { label: "Captain choice", value: "most-owned 6 of 7", note: "You prefer the safe captain. Differential captains are shown as an option, not first." },
  { label: "Risk style", value: "Cautious", note: "You often save transfers when the news is unclear before the deadline." },
];

export const SAMPLE_GOAL = "Protect overall rank";

export const SAMPLE_COUNTS = { suggestions: SAMPLE_ENTRIES.length, chat: 34, pending: 1, ratings: 5 };
