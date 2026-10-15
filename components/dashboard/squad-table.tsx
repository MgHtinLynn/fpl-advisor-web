import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import { FixtureStrip } from "./fixture-strip";
import type { Availability, Player, Pos, SquadPlayer } from "@/lib/contracts";
import { money } from "@/lib/dashboard/suggestions";

const GROUPS: [Pos, string][] = [
  ["GK", "Goalkeepers"],
  ["DEF", "Defenders"],
  ["MID", "Midfielders"],
  ["FWD", "Forwards"],
];

const AVAIL: Record<Availability, { label: string; className: string }> = {
  fit: { label: "Fit", className: "bg-avail-fit text-avail-fit-fg" },
  "75": { label: "75%", className: "bg-avail-75 text-avail-75-fg" },
  "50": { label: "50%", className: "bg-avail-50 text-avail-50-fg" },
  out: { label: "Out", className: "bg-avail-out text-avail-out-fg" },
};

function AvailabilityBadge({ player }: { player: Player }) {
  const a = AVAIL[player.status];
  return (
    <Badge variant="plain" className={cn("font-semibold", a.className)}>
      {player.statusLabel ?? a.label}
    </Badge>
  );
}

export function SquadTable({ players, gws }: { players: SquadPlayer[]; gws: number[] }) {
  return (
    <div tabIndex={0} role="region" aria-label="Squad table" className="overflow-x-auto rounded-xl border bg-card">
      <table className="w-full min-w-170">
        <caption className="sr-only">Squad by position, with price, availability and next 5 fixtures</caption>
        <colgroup span={3} />
        <colgroup span={5} />
        <thead className="bg-muted text-xs font-semibold tracking-label text-muted-foreground uppercase">
          <tr>
            <th scope="col" rowSpan={2} className="pt-2.5 pr-1.5 pb-2 pl-4.5 text-left align-bottom">
              Player
            </th>
            <th scope="col" rowSpan={2} className="px-1.5 pt-2.5 pb-2 text-left align-bottom">
              Price
            </th>
            <th scope="col" rowSpan={2} className="px-1.5 pt-2.5 pb-2 text-left align-bottom">
              Status
            </th>
            <th scope="colgroup" colSpan={5} className="pt-2.5 pr-4.5 pl-0.5 text-left">
              Next 5 fixtures
            </th>
          </tr>
          <tr className="border-b border-divider">
            {gws.map((gw) => (
              <th key={gw} scope="col" className="px-0.5 pt-1 pb-2 text-center font-mono tracking-normal normal-case last:pr-4.5">
                GW{gw}
              </th>
            ))}
          </tr>
        </thead>
        {GROUPS.map(([pos, label]) => (
          <tbody key={pos}>
            <tr>
              <th
                scope="rowgroup"
                colSpan={8}
                className="border-b border-divider bg-muted px-4.5 py-2.5 text-left text-xs font-semibold tracking-eyebrow text-muted-foreground uppercase"
              >
                {label}
              </th>
            </tr>
            {players
              .filter((p) => p.pos === pos)
              .map((p) => (
                <tr key={p.id} className="border-b border-divider-row">
                  <th scope="row" className="py-2.5 pr-1.5 pl-4.5 text-left font-normal">
                    <span className="block text-row font-semibold">
                      {p.name}
                      {p.bench ? (
                        <Badge variant="outline" className="ml-1">
                          Bench
                        </Badge>
                      ) : null}
                      {p.pending ? (
                        <Badge variant="outline" className="ml-1">
                          Pending
                        </Badge>
                      ) : null}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {p.club}
                      {p.news ? ` · ${p.news}` : ""}
                    </span>
                  </th>
                  <td className="px-1.5 font-mono text-sm">{money(p.price)}</td>
                  <td className="px-1.5">
                    <AvailabilityBadge player={p} />
                  </td>
                  <FixtureStrip slots={p.fixtures} gws={gws} />
                </tr>
              ))}
          </tbody>
        ))}
      </table>
    </div>
  );
}
