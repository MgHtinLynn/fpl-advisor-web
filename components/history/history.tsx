"use client";

import { useState } from "react";
import { DataPanel } from "./data-panel";
import { DecisionFilter, type Filter } from "./decision-filter";
import { DecisionTable } from "./decision-table";
import { HistorySummary } from "./history-summary";
import { ProfilePanel } from "./profile-panel";
import { SAMPLE_ENTRIES, type Entry } from "./sample";

const matches = (e: Entry, f: Filter) =>
  f === "all" ? true : f === "rechecked" ? !!e.rechecked : f === "captain" ? e.kind === "captain" : e.decision === f;

export function History() {
  const [filter, setFilter] = useState<Filter>("all");
  const [deleted, setDeleted] = useState(false);
  const entries = deleted ? [] : SAMPLE_ENTRIES;

  return (
    <>
      <HistorySummary entries={entries} />
      <div className="flex flex-wrap items-start gap-5">
        <section aria-labelledby="log-h" className="flex min-w-0 flex-[999_1_640px] flex-col gap-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2.5">
            <h2 id="log-h" className="text-xl font-bold">
              Decision log
            </h2>
            <div className="flex-auto" />
            <DecisionFilter value={filter} onChange={setFilter} />
          </div>
          <DecisionTable
            rows={entries.filter((e) => matches(e, filter))}
            emptyText={
              deleted ? "No history on this device. New suggestions will appear here." : "No suggestions match this filter."
            }
          />
        </section>
        <div className="flex min-w-0 flex-[1_1_360px] flex-col gap-5">
          <ProfilePanel deleted={deleted} />
          <DataPanel deleted={deleted} onDeleted={() => setDeleted(true)} />
        </div>
      </div>
    </>
  );
}
