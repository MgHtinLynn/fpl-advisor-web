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

/** "1d 2h left", or "30m left" in the last hour. */
export function timeLeft(ms: number) {
  if (ms <= 0) return "deadline passed";
  const min = Math.floor(ms / 60_000);
  const h = Math.floor(min / 60);
  return h < 1 ? `${min}m left` : `${Math.floor(h / 24)}d ${h % 24}h left`;
}

/** The next gameweek's deadline from Supabase, refreshed every 5 minutes and on focus; null until loaded, or for good without a client or on error. */
export function useNextDeadline() {
  const [next, setNext] = useState<{ gw: number; deadline: string; left: string } | null>(null);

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
          if (!live || !data?.deadline) return;
          const at = Date.parse(data.deadline);
          setNext({ gw: data.id, deadline: thaiTime(at), left: timeLeft(at - Date.now()) });
        });
    load();
    const timer = setInterval(load, 5 * 60_000);
    window.addEventListener("focus", load);
    return () => {
      live = false;
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);

  return next;
}
