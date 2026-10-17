import { expect, it } from "vitest";
import { thaiTime, timeLeft } from "./use-next-deadline";

it("formats the deadline tile in Thailand time", () => {
  expect(thaiTime(Date.parse("2026-10-17T10:00:00+00:00"))).toBe("Sat 17 Oct · 17:00"); // GW7
  expect(thaiTime(Date.parse("2026-09-12T17:00:00+00:00"))).toBe("Sun 13 Sep · 00:00");
  expect(timeLeft((26 * 60 + 59) * 60_000)).toBe("1d 2h left");
  expect(timeLeft(30 * 60_000)).toBe("30m left");
  expect(timeLeft((5 * 60 + 12) * 60_000)).toBe("5h 12m left"); // the last day, not "0d 5h"
  expect(timeLeft(0)).toBe("deadline passed");
});
