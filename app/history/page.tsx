import type { Metadata } from "next";
import { AppHeader } from "@/components/app-shell/app-header";
import { History } from "@/components/history/history";

export const metadata: Metadata = { title: "History" };

export default function HistoryPage() {
  return (
    <>
      {/* ponytail: "Sample data" chip while History shows sample data; phase 4 (History with real outcomes) removes it (PLAN §9). */}
      <AppHeader current="history" replayLabel="Sample data" />
      <main className="mx-auto flex max-w-app flex-col gap-5 p-6">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-2">
          <h1 className="text-page font-bold tracking-[-0.01em]">History</h1>
          <p className="text-sm text-muted-foreground">
            Every suggestion, what you decided, and what happened next. Transfers are compared with making no transfer,
            minus 4 per hit; captains with your own pick.
          </p>
        </div>
        <History />
      </main>
    </>
  );
}
