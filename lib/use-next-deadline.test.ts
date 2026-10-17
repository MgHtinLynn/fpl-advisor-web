import { describe, expect, it } from "vitest";
import { deadlineView, freshness, parseNextGw, thaiTime, timeLeft } from "./use-next-deadline";

it("formats the deadline tile in Thailand time", () => {
  expect(thaiTime(Date.parse("2026-10-17T10:00:00+00:00"))).toBe("Sat 17 Oct · 17:00"); // GW7
  expect(thaiTime(Date.parse("2026-09-12T17:00:00+00:00"))).toBe("Sun 13 Sep · 00:00");
  expect(thaiTime(Date.parse("2026-10-01T03:05:00+00:00"))).toBe("Thu 1 Oct · 10:05"); // no leading zero on the day
  expect(timeLeft((26 * 60 + 59) * 60_000)).toBe("1d 2h left");
  expect(timeLeft(30 * 60_000)).toBe("30m left");
  expect(timeLeft((5 * 60 + 12) * 60_000)).toBe("5h 12m left"); // the last day, not "0d 5h"
  expect(timeLeft(0)).toBe("deadline passed");
});

it("rounds the time left down at each unit's boundary", () => {
  expect(timeLeft(-1)).toBe("deadline passed");
  expect(timeLeft(59_999)).toBe("0m left"); // the last minute
  expect(timeLeft(60_000)).toBe("1m left");
  expect(timeLeft(3_600_000)).toBe("1h 0m left");
  expect(timeLeft(86_399_999)).toBe("23h 59m left");
  expect(timeLeft(86_400_000)).toBe("1d 0h left");
});

describe("the next deadline", () => {
  // GW7's row in Supabase's gameweeks table, read on Friday 16 Oct at 15:00 Thailand time.
  const row = { id: 7, deadline: "2026-10-17T10:00:00+00:00" };
  const now = Date.parse("2026-10-16T08:00:00Z");

  it("reads the gameweek and its deadline from the row", () => {
    expect(parseNextGw(row)).toEqual({ gw: 7, at: 1792231200000 });
    expect(deadlineView(parseNextGw(row), now)).toEqual({ gw: 7, deadline: "Sat 17 Oct · 17:00", left: "1d 2h left" });
  });

  it("shows nothing without a row or a readable deadline", () => {
    expect(parseNextGw(null)).toBeNull();
    expect(parseNextGw({ id: 7, deadline: null })).toBeNull();
    expect(parseNextGw({ id: 7, deadline: "soon" })).toBeNull();
    expect(deadlineView(null, now)).toBeNull();
  });
});

describe("freshness", () => {
  // The collector's last ok run; the pill reads it against the browser's clock.
  const ran = Date.parse("2026-10-18T06:00:00Z");
  const MIN = 60_000;

  it("says how long ago the collector ran, never less than 1 min, in whole hours from 60 min", () => {
    expect(freshness(ran, ran)).toEqual({ text: "collector ran 1 min ago", stale: false });
    expect(freshness(ran, ran + 14 * MIN).text).toBe("collector ran 14 min ago");
    expect(freshness(ran, ran + 59 * MIN + 29_000).text).toBe("collector ran 59 min ago");
    expect(freshness(ran, ran + 59 * MIN + 30_000).text).toBe("collector ran 1 h ago"); // rounds to 60 min
    expect(freshness(ran, ran + 179 * MIN).text).toBe("collector ran 2 h ago");
    expect(freshness(ran, ran - 5 * MIN)).toEqual({ text: "collector ran 1 min ago", stale: false }); // a fast clock
  });

  it("turns stale only after 2 hours", () => {
    expect(freshness(ran, ran + 120 * MIN)).toEqual({ text: "collector ran 2 h ago", stale: false });
    expect(freshness(ran, ran + 120 * MIN + 1).stale).toBe(true);
  });
});
