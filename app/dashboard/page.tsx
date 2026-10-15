import type { Metadata } from "next";
import { AppHeader } from "@/components/app-shell/app-header";
import { Dashboard } from "@/components/dashboard/dashboard";
import { DashboardFooter } from "@/components/dashboard/dashboard-footer";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <>
      {/* ponytail: "Sample data" chip while phase 1 shows sample data; phase 3 removes it (PLAN §9). */}
      <AppHeader current="dashboard" freshness="collector ran 14 min ago" replayLabel="Sample data" />
      <main className="mx-auto flex max-w-app flex-col gap-5 p-6">
        <h1 className="sr-only">Dashboard</h1>
        <Dashboard />
        <DashboardFooter />
      </main>
    </>
  );
}
