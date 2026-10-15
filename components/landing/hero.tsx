import { ExampleSuggestion } from "./example-suggestion";
import { TeamIdForm } from "./team-id-form";

export function Hero() {
  return (
    <section className="flex flex-wrap items-center gap-10">
      <div className="flex min-w-0 grow basis-120 flex-col gap-5.5">
        <p className="text-meta font-semibold uppercase tracking-eyebrow text-primary">
          Transfer advice for Fantasy Premier League
        </p>
        <h1 className="text-display font-bold tracking-[-0.02em]">
          Better transfer decisions, with the reasons shown.
        </h1>
        <p className="max-w-140 text-lg text-ink-2">
          FPL Advisor reads the latest injury news, checks the fixtures and remembers your past
          decisions. It suggests three transfer options, a captain and a chip decision, each with a
          confidence level. You decide.
        </p>
        <TeamIdForm />
      </div>
      <ExampleSuggestion />
    </section>
  );
}
