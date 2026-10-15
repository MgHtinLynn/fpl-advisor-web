import { LogoMark } from "@/components/app-shell/logo";

const LINK = "px-2 py-2.5 text-sm font-semibold text-ink-2 no-underline";

export function LandingHeader() {
  return (
    <header className="border-b bg-card">
      <div className="mx-auto flex max-w-landing flex-wrap items-center gap-x-6 gap-y-3 px-6 py-3.5">
        <div className="flex items-center gap-2.5">
          <LogoMark />
          <span className="text-lg font-bold tracking-[-0.01em]">FPL Advisor</span>
        </div>
        <div className="flex-auto" />
        <nav aria-label="On this page" className="flex flex-wrap gap-x-6">
          <a href="#how" className={LINK}>
            How it works
          </a>
          <a href="#privacy" className={LINK}>
            Privacy
          </a>
        </nav>
      </div>
    </header>
  );
}
