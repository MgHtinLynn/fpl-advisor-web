import { useEffect, useState } from "react";
import { supabase } from "./supabase";

// en-US for "Sep" (en-GB says "Sept"); the parts are reassembled in the design's order.
const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: "Asia/Bangkok",
  weekday: "short",
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
});

/** "Sat 17 Oct · 17:00", Thailand time. */
export function thaiTime(ms: number) {
  const p = Object.fromEntries(parts.formatToParts(ms).map((x) => [x.type, x.value]));
  return `${p.weekday} ${p.day} ${p.month} · ${p.hour}:${p.minute}`;
}

/** "1d 2h left", "5h 12m left" on the last day, or "30m left" in the last hour. */
export function timeLeft(ms: number) {
  if (ms <= 0) return "deadline passed";
  const min = Math.floor(ms / 60_000);
  const h = Math.floor(min / 60);
  return h < 1 ? `${min}m left` : h < 24 ? `${h}h ${min % 60}m left` : `${Math.floor(h / 24)}d ${h % 24}h left`;
}

const STALE_MS = 2 * 60 * 60_000;

/** "collector ran 14 min ago" for the header pill (at least 1 min, whole hours from 60), stale after 2 hours. */
export function freshness(ranAtMs: number, nowMs: number) {
  const ago = nowMs - ranAtMs;
  const minutes = Math.max(1, Math.round(ago / 60_000));
  const text = `collector ran ${minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h`} ago`;
  return { text, stale: ago > STALE_MS };
}

/** The next gameweek from its gameweeks row; null without one or without a readable deadline. */
export function parseNextGw(row: { id: number; deadline: string | null } | null) {
  const at = row?.deadline ? Date.parse(row.deadline) : NaN;
  return row && Number.isFinite(at) ? { gw: row.id, at } : null;
}

/** The countdown at `now`: the deadline in Thailand time and the time left. */
export const deadlineView = (next: { gw: number; at: number } | null, now: number) =>
  next && { gw: next.gw, deadline: thaiTime(next.at), left: timeLeft(next.at - now) };

/** The next gameweek's deadline from Supabase, refreshed every 5 minutes and on focus, with the time left ticking
 *  every 30 s; null until loaded, or for good without a client or on error. */
export function useNextDeadline() {
  const [next, setNext] = useState<{ gw: number; at: number } | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    const db = supabase;
    if (!db) return;
    let live = true;
    const load = () =>
      db
        .from("gameweeks")
        .select("id, deadline")
        .eq("is_next", true)
        .limit(1)
        .maybeSingle()
        .then(({ data }) => {
          const n = parseNextGw(data);
          if (!live || !n) return;
          setNext(n);
          setNow(Date.now());
        });
    load();
    const timer = setInterval(load, 5 * 60_000);
    const tick = setInterval(() => setNow(Date.now()), 30_000);
    window.addEventListener("focus", load);
    return () => {
      live = false;
      clearInterval(timer);
      clearInterval(tick);
      window.removeEventListener("focus", load);
    };
  }, []);

  return deadlineView(next, now);
}
