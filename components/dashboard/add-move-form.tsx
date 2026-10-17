import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { PendingMove, Pos, SquadPlayer } from "@/lib/contracts";
import { money } from "@/lib/dashboard/suggestions";
import { supabase } from "@/lib/supabase";

export const SELECT =
  "min-h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-50";

type InPlayer = { id: number; name: string; club: string; price: number; pos: Pos };
const POS: Pos[] = ["GK", "DEF", "MID", "FWD"]; // players.position 1–4

// ponytail: every player in one read (about 800 rows, under PostgREST's 1,000-row default); page by position past that.
async function loadPlayers(): Promise<InPlayer[]> {
  const { data, error } = await supabase!
    .from("players")
    .select("id, web_name, now_cost, position, teams(short_name)")
    .order("web_name");
  if (error) throw error;
  return data.map((p) => ({
    id: p.id,
    name: p.web_name ?? `Player ${p.id}`,
    club: p.teams?.short_name ?? "?",
    price: (p.now_cost ?? 0) / 10,
    pos: POS[(p.position ?? 0) - 1],
  }));
}

export function AddMoveForm({ squad, onAdd }: { squad: SquadPlayer[]; onAdd: (move: PendingMove) => void }) {
  const [outId, setOutId] = useState("");
  const [inId, setInId] = useState("");
  // Loaded the first time a player out is chosen; "error" retries on the next choice.
  const [players, setPlayers] = useState<InPlayer[] | "loading" | "error" | null>(null);
  const out = squad.find((p) => String(p.id) === outId);
  const options = Array.isArray(players)
    ? players.filter((c) => c.pos === out?.pos && !squad.some((p) => p.id === c.id))
    : [];
  const note = !supabase
    ? "The live player list isn’t connected on this server, so moves can’t be added here yet."
    : players === "error"
      ? "Couldn’t load the player list. Choose the player out again to retry."
      : "";

  return (
    <form
      aria-labelledby="add-move-h"
      className="flex flex-col gap-2.5 border-t border-divider pt-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        const inn = options.find((c) => String(c.id) === inId);
        if (!out || !inn) return;
        onAdd({
          label: `${out.name} → ${inn.name}`,
          out: out.name,
          in: inn.name,
          outId: out.id,
          inId: inn.id,
          inCost: Math.round(inn.price * 10),
          outSell: Math.round(out.sell * 10),
        });
        setOutId("");
        setInId("");
      }}
    >
      <div>
        <h3 id="add-move-h" className="text-sm font-semibold">
          Add a move you made in the FPL app
        </h3>
        <p role="status" className="text-xs text-muted-foreground">
          {note}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="flex grow basis-50 flex-col gap-1.5">
          <Label htmlFor="move-out" className="text-meta text-ink-2">
            Player out
          </Label>
          <select
            id="move-out"
            required
            disabled={!supabase}
            value={outId}
            onChange={(e) => {
              setOutId(e.target.value);
              setInId("");
              if (players === null || players === "error") {
                setPlayers("loading");
                // On failure the player out is cleared, so choosing him again fires change and retries.
                loadPlayers().then(setPlayers, () => {
                  setPlayers("error");
                  setOutId("");
                });
              }
            }}
            className={SELECT}
          >
            <option value="">Choose a player</option>
            {squad.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.club}, {money(p.price)})
              </option>
            ))}
          </select>
        </div>
        <div className="flex grow basis-50 flex-col gap-1.5">
          <Label htmlFor="move-in" className="text-meta text-ink-2">
            Player in (same position)
          </Label>
          <select
            id="move-in"
            required
            disabled={!options.length}
            value={inId}
            onChange={(e) => setInId(e.target.value)}
            className={SELECT}
          >
            <option value="">
              {!out ? "Choose the player out first" : players === "loading" ? "Loading players…" : "Choose a player"}
            </option>
            {options.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.club}, {money(p.price)})
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline" disabled={!supabase}>
          Add move
        </Button>
      </div>
    </form>
  );
}
