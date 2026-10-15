const STEPS = [
  {
    label: "01 · Reads",
    title: "Game data and injury news, every hour",
    body: `Turns news like "Hamstring injury – expected back 24 Oct" into an injury type and a return date. The chance of playing comes from FPL's own data.`,
  },
  {
    label: "02 · Connects",
    title: "Players, teams and fixtures",
    body: "A knowledge graph knows who plays whom, at home or away, and how hard it is.",
  },
  {
    label: "03 · Remembers",
    title: "Your past decisions",
    body: "Finds weeks like this one in your history and learns your style. What it learns is saved on your device.",
  },
  {
    label: "04 · Explains",
    title: "Transfers, captain and chip, with reasons",
    body: "You accept or reject. When the news changes, it checks its advice again.",
  },
];

export function HowItWorks() {
  return (
    <section id="how" aria-labelledby="how-h" className="flex flex-col gap-5.5">
      <h2 id="how-h" className="text-page font-bold tracking-[-0.01em]">
        How it works
      </h2>
      <ol role="list" className="grid grid-cols-[repeat(auto-fit,minmax(230px,1fr))] gap-3.5">
        {STEPS.map((s) => (
          <li key={s.label} className="flex flex-col gap-2.5 rounded-xl border bg-card p-5">
            <p className="font-mono text-meta font-semibold text-primary">{s.label}</p>
            <h3 className="text-step font-semibold">{s.title}</h3>
            <p className="text-sm leading-normal text-ink-2">{s.body}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
