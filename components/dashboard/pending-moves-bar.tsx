import { useRef } from "react";
import { Button } from "@/components/ui/button";
import { AddMoveForm } from "./add-move-form";
import type { PendingMove, SquadPlayer } from "@/lib/contracts";

export function PendingMovesBar({
  pending,
  squad,
  onUndo,
  onAdd,
}: {
  pending: PendingMove[];
  squad: SquadPlayer[];
  onUndo: (label: string) => void;
  /** Why the move was refused, or null once it is added. */
  onAdd: (move: PendingMove) => string | null;
}) {
  const statusRef = useRef<HTMLParagraphElement>(null);
  const n = pending.length;

  return (
    <div className="flex flex-col gap-3 rounded-xl border bg-card px-4.5 py-3.5">
      <p ref={statusRef} role="status" tabIndex={-1} className="text-sm">
        {n ? (
          <span className="font-semibold">
            {n} pending move{n > 1 ? "s" : ""}
          </span>
        ) : (
          <span className="text-muted-foreground">
            No pending moves. Mark an accepted suggestion as made, or add a move below.
          </span>
        )}
      </p>
      {n ? (
        <ul className="flex flex-col gap-2">
          {pending.map((m) => (
            <li key={m.label} className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <span className="text-sm">
                <span className="font-semibold">{m.label}</span>
                <span className="text-muted-foreground"> · until the deadline</span>
              </span>
              <Button
                variant="outline"
                onClick={() => {
                  onUndo(m.label);
                  statusRef.current?.focus(); // the row and its button are gone
                }}
              >
                Undo<span className="sr-only"> {m.label}</span>
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <AddMoveForm squad={squad} onAdd={onAdd} />
    </div>
  );
}
