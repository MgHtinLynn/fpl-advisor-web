import { expect, it } from "vitest";
import { runner } from "./run";

// Records what the dashboard would set: busy, the error cleared ("ok") or shown ("fail: …").
function recorder() {
  const log: string[] = [];
  const r = runner({
    busy: (b) => log.push(`busy ${b}`),
    ok: () => log.push("ok"),
    fail: (e) => log.push(`fail: ${(e as Error).message}`),
  });
  return { log, r };
}

// Work that settles when the test says so; `live` is what the runner handed it.
function deferred() {
  const d = {} as { live: () => boolean; resolve: () => void; reject: (e: Error) => void };
  const work = (live: () => boolean) => new Promise<void>((resolve, reject) => void Object.assign(d, { live, resolve, reject }));
  return { d, work };
}

it("drops a superseded run: its signal aborts and its error never shows", async () => {
  const { log, r } = recorder();
  const a = deferred();
  const b = deferred();
  const first = r.run(a.work);
  const firstSignal = r.signal;
  const second = r.run(b.work);
  expect([firstSignal.aborted, r.signal.aborted]).toEqual([true, false]);
  expect([a.d.live(), b.d.live()]).toEqual([false, true]);

  a.d.reject(new Error("old"));
  await first;
  expect(log).toEqual(["busy true", "busy true"]);
  b.d.resolve();
  await second;
  expect(log).toEqual(["busy true", "busy true", "ok", "busy false"]);
});

it("keeps the live run's error up when a superseded run succeeds after it", async () => {
  const { log, r } = recorder();
  const a = deferred();
  const first = r.run(a.work);
  await r.run(async () => {
    throw new Error("FPL busy");
  });
  a.d.resolve();
  await first;
  expect(log).toEqual(["busy true", "busy true", "fail: FPL busy", "busy false"]);
});

it("shows the live run's error, and clears it only when a later run succeeds", async () => {
  const { log, r } = recorder();
  await r.run(async () => {
    throw new Error("FPL busy");
  });
  expect(log).toEqual(["busy true", "fail: FPL busy", "busy false"]);
  await r.run(async () => {});
  expect(log.slice(3)).toEqual(["busy true", "ok", "busy false"]);
});
