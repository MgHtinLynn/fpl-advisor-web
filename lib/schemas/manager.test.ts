import { describe, expect, it } from "vitest";
import type { PendingMove } from "../contracts";
import { managerStateRequestSchema, MAX_PENDING, pendingMoveSchema } from "./manager";

const accepts = (teamId: unknown, pending: unknown[] = []) => managerStateRequestSchema.safeParse({ teamId, pending }).success;
const keeps = (move: object) => pendingMoveSchema.safeParse(move).success;

describe("managerStateRequestSchema", () => {
  it("takes a team ID of 1 to 10 digits, as a string only", () => {
    for (const teamId of ["1", "7654321", "1234567890"]) expect(accepts(teamId), teamId).toBe(true);
    for (const teamId of ["", "12345678901", "abc", "12a", "12 34", "123/../1", " 123", "123\n", "-1", 7654321]) {
      expect(accepts(teamId), JSON.stringify(teamId)).toBe(false);
    }
  });

  it("takes at most 40 pending moves (PLAN §6)", () => {
    const moves = (n: number) => Array.from({ length: n }, () => ({ label: "x" }));
    expect(MAX_PENDING).toBe(40);
    expect(accepts("7654321", moves(40))).toBe(true);
    expect(accepts("7654321", moves(41))).toBe(false);
    expect(managerStateRequestSchema.safeParse({ teamId: "7654321" }).success).toBe(false);
  });
});

describe("pendingMoveSchema", () => {
  it("keeps every contract field of a transfer and a chip move", () => {
    // Cash (£4.4m sale) → Hall (£5.3m buy) in GW7, and Bench Boost the same week.
    const transfer: PendingMove = { label: "Cash → Hall", out: "Cash", in: "Hall", outId: 32, inId: 449, gw: 7, inCost: 53, outSell: 44 };
    const chip: PendingMove = { label: "Play Bench Boost", chip: "bboost", gw: 7 };
    expect(pendingMoveSchema.parse(transfer)).toEqual(transfer);
    expect(pendingMoveSchema.parse(chip)).toEqual(chip);
  });

  it("strips unknown keys", () => {
    expect(pendingMoveSchema.parse({ label: "Captain Haaland", captain: 401 })).toEqual({ label: "Captain Haaland" });
  });

  it("takes prices as integer tenths of £m from 0 to 300, never £m", () => {
    for (const key of ["inCost", "outSell"]) {
      for (const v of [0, 53, 300]) expect(keeps({ label: "x", [key]: v }), `${key} ${v}`).toBe(true);
      for (const v of [5.3, -1, 301]) expect(keeps({ label: "x", [key]: v }), `${key} ${v}`).toBe(false);
    }
  });

  it("takes gameweeks 1–38 and positive integer player ids", () => {
    for (const v of [1, 38]) expect(keeps({ label: "x", gw: v }), `gw ${v}`).toBe(true);
    for (const v of [0, 39, 7.5]) expect(keeps({ label: "x", gw: v }), `gw ${v}`).toBe(false);
    for (const key of ["outId", "inId"]) {
      expect(keeps({ label: "x", [key]: 1 }), `${key} 1`).toBe(true);
      for (const v of [0, -1, 1.5]) expect(keeps({ label: "x", [key]: v }), `${key} ${v}`).toBe(false);
    }
  });

  it("takes only FPL's four chips", () => {
    for (const chip of ["wildcard", "freehit", "bboost", "3xc"]) expect(keeps({ label: "x", chip }), chip).toBe(true);
    for (const chip of ["triplecaptain", "manager"]) expect(keeps({ label: "x", chip }), chip).toBe(false);
  });

  it("caps the label at 200 characters and the names at 100", () => {
    expect(keeps({ label: "a".repeat(200), out: "a".repeat(100), in: "a".repeat(100) })).toBe(true);
    expect(keeps({ label: "a".repeat(201) })).toBe(false);
    expect(keeps({ label: "x", out: "a".repeat(101) })).toBe(false);
    expect(keeps({ label: "x", in: "a".repeat(101) })).toBe(false);
    expect(keeps({})).toBe(false);
  });
});
