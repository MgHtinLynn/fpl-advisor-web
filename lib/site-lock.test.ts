import { describe, expect, it } from "vitest";
import { unlocks } from "./site-lock";

const basic = (s: string) => "Basic " + btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe("unlocks", () => {
  it("accepts the exact user and password, including ':' and non-ASCII in the password", async () => {
    expect(await unlocks(basic("demo:pa:ss"), "demo", "pa:ss")).toBe(true);
    expect(await unlocks(basic("demo:รหัส"), "demo", "รหัส")).toBe(true);
  });

  it("rejects wrong, missing or malformed credentials", async () => {
    expect(await unlocks(basic("demo:wrong"), "demo", "right")).toBe(false);
    expect(await unlocks(basic("other:right"), "demo", "right")).toBe(false);
    expect(await unlocks(null, "demo", "right")).toBe(false);
    expect(await unlocks("Bearer abc", "demo", "right")).toBe(false);
    expect(await unlocks("Basic %%%", "demo", "right")).toBe(false);
  });

  it("fails closed when the lock is not configured", async () => {
    expect(await unlocks(basic(":"), "", "")).toBe(false);
    expect(await unlocks(basic("demo:"), "demo", undefined)).toBe(false);
  });
});
