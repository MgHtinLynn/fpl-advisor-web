import { describe, expect, it } from "vitest";
import type { Feedback } from "../contracts";
import { compileProfile, riskStyle, type PastIn } from "./profile";

const week = (gw: number, over: Partial<PastIn> = {}): PastIn => ({
  gw,
  points: 50,
  overallRank: 1,
  bank: 0,
  transfers: [],
  hit: 0,
  chip: null,
  ...over,
});
const moves = (n: number) => Array.from({ length: n }, (_, i) => ({ outId: i + 1, inId: i + 100 }));
const value = (items: ReturnType<typeof compileProfile>, key: string) => items.find((i) => i.key === key)!;

describe("compileProfile", () => {
  it("counts hits, transfers and chips from the FPL record", () => {
    const past = [
      week(5, { hit: 4, transfers: moves(2) }),
      week(6, { chip: "wildcard", transfers: moves(10) }),
      week(7, { hit: 8, chip: "3xc", transfers: moves(3) }),
    ];
    const p = compileProfile(past, []);
    expect(value(p, "hits")).toMatchObject({ value: "2 in 3 GWs", note: "12 points spent on extra transfers." });
    expect(value(p, "transfers").value).toBe("15 in 3 GWs");
    expect(value(p, "chips").value).toBe("Wildcard GW6, Triple Captain GW7");
  });

  it("reads an empty record without inventing a style", () => {
    const p = compileProfile([], []);
    expect(p.map((i) => i.value)).toEqual(["0 in 0 GWs", "0 in 0 GWs", "None", "Not enough weeks yet", "No answers yet", "None yet"]);
    expect(value(compileProfile([week(1)], []), "transfers").value).toBe("0 in 1 GW");
  });

  it("counts a rating alone in the average, never as advice taken", () => {
    const fb: Feedback[] = [
      { suggestionId: "v", candidateId: "t:1>2", decision: "accepted", rating: 5, at: "" },
      { suggestionId: "v", candidateId: "c:9", decision: "rejected", at: "" },
      { suggestionId: "v", candidateId: "roll", rating: 2, at: "" },
    ];
    const p = compileProfile([], fb);
    expect(value(p, "advice").value).toBe("1 of 2");
    expect(value(p, "ratings").value).toBe("3.5 / 5");
  });
});

describe("riskStyle", () => {
  it("labels the record from hits, transfers per week and rolls (Wildcard and Free Hit weeks left out)", () => {
    expect(riskStyle([week(1), week(2), week(3), week(4, { transfers: moves(1) })])).toBe("Cautious");
    expect(riskStyle([week(1), week(2, { hit: 4, transfers: moves(2) }), week(3, { transfers: moves(1) })])).toBe("Aggressive");
    expect(riskStyle([week(1), week(2, { transfers: moves(1) }), week(3, { transfers: moves(1) })])).toBe("Balanced");
    expect(riskStyle([week(1), week(2), week(3, { chip: "wildcard", transfers: moves(12) })])).toBeNull(); // one normal week
    // A late joiner's first week (unlimited changes, nothing saved) is no rolled week.
    expect(riskStyle([week(10), week(11), week(12, { transfers: moves(2) }), week(13, { transfers: moves(1) })])).toBe("Balanced");
  });
});
