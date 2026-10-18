import Link from "next/link";
import { useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button } from "@/components/ui/button";
import { store } from "@/lib/store";

export type Counts = { versions: number; decisions: number; ratings: number; pending: number; chat: number };

export function DataPanel({ counts, hasTeam, onDeleted }: { counts: Counts; hasTeam: boolean; onDeleted: () => void }) {
  const [confirming, setConfirming] = useState(false);
  const [notice, setNotice] = useState("");
  const exportRef = useRef<HTMLButtonElement>(null);
  const deleteRef = useRef<HTMLButtonElement>(null);

  const rows = [
    ["Suggestion versions", counts.versions],
    ["Accept / Reject decisions", counts.decisions],
    ["Why? ratings", counts.ratings],
    ["Pending moves", counts.pending],
    ["Chat messages (not exported)", counts.chat],
  ] as const;

  async function exportJson() {
    try {
      const url = URL.createObjectURL(new Blob([await store.exportJson()], { type: "application/json" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = "fpl-advisor-export.json";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setNotice("Exported fpl-advisor-export.json to your downloads.");
    } catch {
      setNotice("Export failed. This browser blocked access to the data on this device.");
    }
  }

  async function confirmDelete() {
    try {
      await store.clearAll();
    } catch {
      setNotice("Nothing was deleted. This browser blocked access to the data on this device.");
      return;
    }
    flushSync(() => {
      onDeleted();
      setConfirming(false);
      setNotice("All data on this device was deleted.");
    });
    exportRef.current?.focus();
  }

  function cancelDelete() {
    flushSync(() => setConfirming(false));
    deleteRef.current?.focus();
  }

  return (
    <section aria-labelledby="data-h" className="flex flex-col gap-3.5 rounded-xl border bg-card p-4.5">
      <div className="flex flex-col gap-1">
        <h2 id="data-h" className="text-lg font-bold">
          Your data on this device
        </h2>
        <p className="text-meta leading-[1.4] text-muted-foreground">
          Nothing below is stored on our server. Clearing your browser data also removes it.
        </p>
      </div>
      <ul className="flex flex-col gap-2 text-sm">
        {rows.map(([label, value]) => (
          <li key={label} className="flex justify-between gap-3">
            <span>{label}</span>
            <span className="font-mono">{value}</span>
          </li>
        ))}
        <li className="flex justify-between gap-3">
          <span>Team ID</span>
          <span>
            <span className="font-mono">{hasTeam ? "saved" : "not saved"}</span> ·{" "}
            <Link href="/">
              {hasTeam ? "Change" : "Add"}
              <span className="sr-only"> team ID</span>
            </Link>
          </span>
        </li>
      </ul>
      <div className="flex flex-wrap gap-2">
        <Button ref={exportRef} onClick={exportJson}>
          Export as JSON
        </Button>
        {!confirming ? (
          <Button
            ref={deleteRef}
            variant="destructive-outline"
            onClick={() => {
              setNotice("");
              setConfirming(true);
            }}
          >
            Delete all
          </Button>
        ) : null}
      </div>
      {confirming ? (
        <div
          role="alertdialog"
          aria-labelledby="delete-title"
          aria-describedby="delete-desc"
          onKeyDown={(e) => e.key === "Escape" && cancelDelete()}
          className="flex flex-col gap-2.5 rounded-lg border border-danger-border bg-danger-subtle p-3.5"
        >
          <p className="text-sm leading-normal text-danger-ink">
            <strong id="delete-title">Delete everything on this device?</strong>{" "}
            <span id="delete-desc">
              Your team ID, suggestions, decisions, ratings, pending moves, chat, goal and saved Gemini key will be
              removed.
              This cannot be undone. Your FPL team is not affected.
            </span>
          </p>
          <div className="flex flex-wrap gap-2">
            <Button variant="destructive" onClick={confirmDelete}>
              Yes, delete all
            </Button>
            {/* Focus moves here when the box opens: the delete button it replaces is gone. */}
            <Button variant="outline" autoFocus onClick={cancelDelete}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
      {/* Live region stays mounted so updates are announced; the negative margin cancels the gap while empty. */}
      <p role="status" className="text-meta text-ink-2 empty:-mt-3.5">
        {notice}
      </p>
    </section>
  );
}
