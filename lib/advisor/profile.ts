// Compiled knowledge (ARCHITECTURE §3.5 step 6): what the manager's FPL record and their answers on this device say
// about them. Pure and types-only, so /api/suggest and the History page build the same profile.
import type { Feedback, PastGw } from "../contracts";
import { CHIP_NAMES } from "./chips";

/** The past[] fields the memory reads (a full PastGw fits). */
export type PastIn = Pick<PastGw, "gw" | "points" | "overallRank" | "bank" | "hit" | "chip"> & {
  transfers: { outId: number; inId: number }[];
};
export type ProfileItem = { key: string; label: string; value: string; note: string };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
/** Weeks whose transfers cost free transfers: after the manager's first week (unlimited before its deadline, GW1 for
 *  most, later for a late joiner), no Wildcard or Free Hit. */
const normalWeeks = (past: PastIn[]) => {
  const first = Math.min(...past.map((p) => p.gw)); // Infinity for no weeks: nothing is left
  return past.filter((p) => p.gw !== first && p.chip !== "wildcard" && p.chip !== "freehit");
};

/**
 * Cautious / Balanced / Aggressive from the record.
 * ponytail: fixed thresholds (a hit in 1 of 4 weeks, 1.5 transfers a week, rolling half the weeks); tune them on the
 * classmates' records if the labels look off.
 */
export function riskStyle(past: PastIn[]) {
  const weeks = normalWeeks(past);
  if (weeks.length < 2) return null;
  const hitRate = weeks.filter((p) => p.hit > 0).length / weeks.length;
  const perWeek = weeks.reduce((t, p) => t + p.transfers.length, 0) / weeks.length;
  const rollRate = weeks.filter((p) => p.transfers.length === 0).length / weeks.length;
  if (hitRate >= 0.25 || perWeek >= 1.5) return "Aggressive";
  if (hitRate === 0 && rollRate >= 0.5) return "Cautious";
  return "Balanced";
}

export function compileProfile(past: PastIn[], feedback: Feedback[]): ProfileItem[] {
  const hits = past.filter((p) => p.hit > 0);
  const spent = hits.reduce((t, p) => t + p.hit, 0);
  const moves = past.reduce((t, p) => t + p.transfers.length, 0);
  const rolled = normalWeeks(past).filter((p) => p.transfers.length === 0).length;
  const chips = past.filter((p) => p.chip).map((p) => `${CHIP_NAMES[p.chip!]} GW${p.gw}`);
  // A rating alone is no answer to the advice, so "taken" counts decided entries and the average every rated one.
  const decided = feedback.filter((f) => f.decision);
  const accepted = decided.filter((f) => f.decision === "accepted").length;
  const rated = feedback.flatMap((f) => (f.rating == null ? [] : [f.rating]));
  const style = riskStyle(past);
  return [
    {
      key: "hits",
      label: "Points hits",
      value: `${hits.length} in ${plural(past.length, "GW")}`,
      note: spent ? `${spent} points spent on extra transfers.` : "You haven't paid for an extra transfer yet.",
    },
    {
      key: "transfers",
      label: "Transfers",
      value: `${moves} in ${plural(past.length, "GW")}`,
      note: `Made in the FPL app, Wildcard and Free Hit weeks included; no transfer in ${plural(rolled, "normal week")}.`,
    },
    { key: "chips", label: "Chips used", value: chips.length ? chips.join(", ") : "None", note: "From your FPL history." },
    {
      key: "style",
      label: "Risk style",
      value: style ?? "Not enough weeks yet",
      note: "From how often you take hits, how many transfers you make and how often you save one.",
    },
    {
      key: "advice",
      label: "Advice taken",
      value: decided.length ? `${accepted} of ${decided.length}` : "No answers yet",
      note: "Your Accept / Reject answers on this device.",
    },
    {
      key: "ratings",
      label: "Why? ratings",
      value: rated.length ? `${(rated.reduce((t, r) => t + r, 0) / rated.length).toFixed(1)} / 5` : "None yet",
      note: rated.length
        ? `How much the reasons helped you decide, over ${plural(rated.length, "rating")}.`
        : "Rate the reasons on a card to tell the advisor what helps.",
    },
  ];
}
