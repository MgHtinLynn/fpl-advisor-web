import type { Metadata } from "next";
import { Hero } from "@/components/landing/hero";
import { HowItWorks } from "@/components/landing/how-it-works";
import { LandingFooter } from "@/components/landing/landing-footer";
import { LandingHeader } from "@/components/landing/landing-header";
import { PrivacySection } from "@/components/landing/privacy-section";

export const metadata: Metadata = {
  title: { absolute: "FPL Advisor · Transfer advice for Fantasy Premier League" },
};

export default function LandingPage() {
  return (
    <>
      <LandingHeader />
      <main className="mx-auto flex max-w-landing flex-col gap-18 px-6 pt-14">
        <Hero />
        <HowItWorks />
        <PrivacySection />
      </main>
      <LandingFooter />
    </>
  );
}
