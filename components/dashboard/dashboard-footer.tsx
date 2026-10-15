export function DashboardFooter() {
  return (
    <footer className="pt-2 pb-6 text-meta leading-normal text-muted-foreground">
      Suggestions are advice, not automatic transfers. Next-gameweek expected points come from FPL’s own{" "}
      <span className="font-mono">ep_next</span>; 3-gameweek figures are our own estimate from it, adjusted for minutes
      played, fixtures and availability. Price trends are estimates because FPL does not publish its price formula.
    </footer>
  );
}
