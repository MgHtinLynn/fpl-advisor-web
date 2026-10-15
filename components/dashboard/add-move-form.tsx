import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { CANDIDATES, money, type Player } from "./sample";

const SELECT =
  "min-h-11 w-full min-w-0 rounded-md border border-input bg-card px-3 text-sm text-foreground disabled:cursor-not-allowed disabled:opacity-50";

export function AddMoveForm({ squad, onAdd }: { squad: Player[]; onAdd: (out: Player, inn: Player) => void }) {
  const [outName, setOutName] = useState("");
  const [inName, setInName] = useState("");
  const out = squad.find((p) => p.name === outName);
  const options = CANDIDATES.filter((c) => c.pos === out?.pos && !squad.some((p) => p.name === c.name));

  return (
    <form
      aria-labelledby="add-move-h"
      className="flex flex-col gap-2.5 border-t border-divider pt-3.5"
      onSubmit={(e) => {
        e.preventDefault();
        const inn = options.find((c) => c.name === inName);
        if (!out || !inn) return;
        onAdd(out, inn);
        setOutName("");
        setInName("");
      }}
    >
      <h3 id="add-move-h" className="text-sm font-semibold">
        Add a move you made in the FPL app
      </h3>
      <div className="flex flex-wrap items-end gap-2.5">
        <div className="flex grow basis-50 flex-col gap-1.5">
          <Label htmlFor="move-out" className="text-meta text-ink-2">
            Player out
          </Label>
          <select
            id="move-out"
            required
            value={outName}
            onChange={(e) => {
              setOutName(e.target.value);
              setInName("");
            }}
            className={SELECT}
          >
            <option value="">Choose a player</option>
            {squad.map((p) => (
              <option key={p.name} value={p.name}>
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
            disabled={!out}
            value={inName}
            onChange={(e) => setInName(e.target.value)}
            className={SELECT}
          >
            <option value="">{out ? "Choose a player" : "Choose the player out first"}</option>
            {options.map((p) => (
              <option key={p.name} value={p.name}>
                {p.name} ({p.club}, {money(p.price)})
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" variant="outline">
          Add move
        </Button>
      </div>
    </form>
  );
}
