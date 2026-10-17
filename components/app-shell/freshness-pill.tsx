"use client";

import { useEffect, useState } from "react";
import { supabase } from "@/lib/supabase";
import { freshness } from "@/lib/use-next-deadline";
import { cn } from "@/lib/utils";

const REFRESH_MS = 5 * 60_000;

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15 14" />
    </svg>
  );
}

/** "collector ran 14 min ago" from the newest ok collector_runs row; amber after 2 hours. */
export function FreshnessPill() {
  // null until the first answer, so the prerendered HTML and the first client render match.
  const [run, setRun] = useState<{ ranAt: number; now: number } | "unavailable" | null>(null);

  useEffect(() => {
    const db = supabase;
    if (!db) return;
    let live = true;
    const load = async () => {
      const { data, error } = await db
        .from("collector_runs")
        .select("ran_at")
        .eq("ok", true)
        .order("ran_at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (live) setRun(error || !data ? "unavailable" : { ranAt: Date.parse(data.ran_at), now: Date.now() });
    };
    load();
    const timer = setInterval(load, REFRESH_MS);
    // The age ticks between refreshes, so the text and the amber switch keep up with the clock.
    const tick = setInterval(() => setRun((r) => (r && r !== "unavailable" ? { ...r, now: Date.now() } : r)), 30_000);
    window.addEventListener("focus", load);
    return () => {
      live = false;
      clearInterval(timer);
      clearInterval(tick);
      window.removeEventListener("focus", load);
    };
  }, []);

  if (!run) return null;

  const { text, stale } =
    run === "unavailable" ? { text: "collector status unavailable", stale: false } : freshness(run.ranAt, run.now);

  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5",
        stale && "border-warn-border bg-warn-subtle text-warn",
      )}
    >
      <ClockIcon />
      {text}
    </span>
  );
}
