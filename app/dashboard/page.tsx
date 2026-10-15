import type { Metadata } from "next";
import { AppHeader } from "@/components/app-shell/app-header";
import { Dashboard } from "@/components/dashboard/dashboard";
import { DashboardFooter } from "@/components/dashboard/dashboard-footer";

export const metadata: Metadata = { title: "Dashboard" };

export default function DashboardPage() {
  return (
    <>
      <AppHeader current="dashboard" />
      <main className="mx-auto flex max-w-app flex-col gap-5 p-6">
        <h1 className="sr-only">Dashboard</h1>
        <Dashboard />
        <DashboardFooter />
      </main>
    </>
  );
}
