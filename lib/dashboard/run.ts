// The dashboard's async runs, one live at a time.

export type Work = (live: () => boolean) => Promise<void>;

/** Runs async work; when a newer run starts (another pending change, a retry), this one's signal is aborted (its
 *  Gemini call stops and is not retried) and its results are dropped. Only the live run settles: `ok` on success,
 *  `fail` with its error, so an error stays up until a run succeeds and a focused Retry button is not pulled out from
 *  under the user. */
export function runner(on: { busy: (busy: boolean) => void; ok: () => void; fail: (error: unknown) => void }) {
  let runs = 0;
  let aborter = new AbortController();
  return {
    /** The live run's: read it before the run's first await. */
    get signal() {
      return aborter.signal;
    },
    async run(work: Work) {
      aborter.abort();
      aborter = new AbortController();
      const id = ++runs;
      const live = () => id === runs;
      on.busy(true);
      try {
        await work(live);
        if (live()) on.ok();
      } catch (e) {
        if (live()) on.fail(e);
      } finally {
        if (live()) on.busy(false);
      }
    },
  };
}
