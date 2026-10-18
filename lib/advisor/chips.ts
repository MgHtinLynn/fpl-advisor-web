import type { ChipName } from "../contracts";

/** Gameweek windows per chip, from bootstrap-static `chips` (verified 16 Oct 2026). One use per window. */
export const CHIP_RULES: Record<ChipName, [from: number, to: number][]> = {
  wildcard: [[2, 19], [20, 38]],
  freehit: [[2, 19], [20, 38]],
  bboost: [[1, 19], [20, 38]],
  "3xc": [[1, 19], [20, 38]],
};

export const CHIP_NAMES: Record<ChipName, string> = {
  wildcard: "Wildcard",
  freehit: "Free Hit",
  bboost: "Bench Boost",
  "3xc": "Triple Captain",
};

export const isChip = (name: string | null | undefined): name is ChipName => !!name && Object.hasOwn(CHIP_RULES, name);

/** Chips still playable at `gw`: its window is open and the chip was not played earlier in that window. FPL's rules
 *  page also forbids Free Hit in consecutive gameweeks (GW19 then GW20), which bootstrap's windows don't show. */
export function chipsLeft(played: { name: string; event: number }[], gw: number): ChipName[] {
  return (Object.keys(CHIP_RULES) as ChipName[]).filter((chip) => {
    const window = CHIP_RULES[chip].find(([from, to]) => gw >= from && gw <= to);
    if (chip === "freehit" && played.some((p) => p.name === chip && p.event === gw - 1)) return false;
    return !!window && !played.some((p) => p.name === chip && p.event >= window[0] && p.event <= window[1]);
  });
}
