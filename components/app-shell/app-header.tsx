import Link from "next/link";
import { LogoMark } from "./logo";

const NAV = [
  { href: "/dashboard", label: "Dashboard", key: "dashboard" },
  { href: "/history", label: "History", key: "history" },
] as const;

type Props = {
  current: (typeof NAV)[number]["key"];
  /** e.g. "collector ran 14 min ago" — phase 1 passes sample text; phase 2 computes it in the browser. */
  freshness?: string;
  /** Data-mode chip: "Sample data" in phase 1, "Replay · GW8 as of Tue" in Replay mode; absent for live data. */
  replayLabel?: string;
};

function ClockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="9" />
      <polyline points="12 7 12 12 15 14" />
    </svg>
  );
}

function LockIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="5" y="11" width="14" height="10" rx="2" />
      <path d="M8 11V7a4 4 0 0 1 8 0v4" />
    </svg>
  );
}

export function AppHeader({ current, freshness, replayLabel }: Props) {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-app flex-wrap items-center gap-x-7 gap-y-4 px-6 py-3.5">
        <Link href="/" className="flex items-center gap-2.5 text-foreground no-underline hover:text-foreground">
          <LogoMark />
          <span className="text-lg font-bold tracking-[-0.01em]">FPL Advisor</span>
        </Link>
        <nav aria-label="Main" className="flex flex-wrap gap-1">
          {NAV.map((item) =>
            item.key === current ? (
              <Link
                key={item.key}
                href={item.href}
                aria-current="page"
                className="rounded-md bg-accent px-3.5 py-2.5 text-sm font-semibold text-accent-foreground no-underline hover:text-accent-foreground"
              >
                {item.label}
              </Link>
            ) : (
              <Link
                key={item.key}
                href={item.href}
                className="rounded-md px-3.5 py-2.5 text-sm font-medium text-ink-2 no-underline hover:bg-muted hover:text-ink-2"
              >
                {item.label}
              </Link>
            ),
          )}
        </nav>
        <div className="flex-auto" />
        <div className="flex flex-wrap items-center gap-2.5 text-meta text-ink-3">
          {freshness ? (
            <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5">
              <ClockIcon />
              {freshness}
            </span>
          ) : null}
          <span className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1.5">
            <LockIcon />
            Your data is saved on this device only
          </span>
          {replayLabel ? (
            <span className="rounded-full bg-secondary px-2.5 py-1.5 font-mono text-xs text-secondary-foreground">
              {replayLabel}
            </span>
          ) : null}
        </div>
      </div>
    </header>
  );
}
