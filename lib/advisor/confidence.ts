// Card confidence, computed in code and never by the LLM (ARCHITECTURE §3.5 step 4).
import { REGULAR } from "./candidates";

const clamp = (x: number) => Math.min(1, Math.max(0, x));

export const confidenceLabel = (value: number) => (value >= 0.7 ? "High" : value >= 0.45 ? "Medium" : "Low");

/** A score minus the best OTHER score of its kind, given the kind's two best scores (code order, not the LLM's). */
export const scoreMargin = (score: number, top: number, second: number) => score - (score >= top ? second : top);

// ponytail: unscheduled fixtures only lower certainty once they show up as blanks (buildKg drops
// gw-null rows); count them per club if postponements start to matter.
/**
 * chance: 0–1 chance of playing of the player the card depends on.
 * margin: points ahead of (+) or behind (−) the next-best candidate of the same kind; +1.5 saturates.
 * blanks: blank gameweeks among the 3 the card counts on.
 * minutes: season minutes of the player the card depends on; fewer than a regular's scale the value down, to
 *   0.6× at 0 minutes (null = unknown, no change).
 */
export function confidence(
  { chance, margin, blanks = 0, minutes }: { chance: number; margin: number; blanks?: number; minutes?: number | null },
) {
  const sample = minutes == null ? 1 : 0.6 + 0.4 * Math.min(1, minutes / REGULAR);
  const raw = (0.25 * clamp(chance) + 0.6 * clamp(0.25 + margin / 2) + 0.15 * clamp(1 - blanks / 3)) * sample;
  const value = Math.round(raw * 100) / 100;
  return { label: confidenceLabel(value), value };
}
