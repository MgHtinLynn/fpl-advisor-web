"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { store } from "@/lib/store";

export function TeamIdForm() {
  const router = useRouter();
  const [teamId, setTeamId] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [returning, setReturning] = useState(false);
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    store
      .get<string>("teamId")
      .then((id) => setReturning(Boolean(id)))
      .catch(() => {});
  }, []);

  async function submit(e: React.SubmitEvent<HTMLFormElement>) {
    e.preventDefault();
    const id = teamId.trim();
    if (!/^\d{1,10}$/.test(id)) {
      setInvalid(true);
      return;
    }
    try {
      // Suggestions, decisions, pending moves and chat belong to the saved team, so a different team starts clean.
      // The new id goes in first, so a dashboard run still in flight for the old team stops writing (its save()).
      const prev = await store.get<string>("teamId");
      await store.set("teamId", id);
      if (prev && prev !== id) {
        await Promise.all((["pending", "suggestions", "feedback", "chat"] as const).map((k) => store.del(k)));
      }
    } catch {
      setBlocked(true);
      return;
    }
    router.push("/dashboard");
  }

  return (
    <form onSubmit={submit} className="flex max-w-130 flex-col gap-2">
      <Label htmlFor="team-id">Your FPL team ID</Label>
      <div className="flex flex-wrap gap-2">
        <Input
          id="team-id"
          inputMode="numeric"
          placeholder="e.g. 1234567"
          value={teamId}
          onChange={(e) => {
            setTeamId(e.target.value);
            setInvalid(false);
          }}
          aria-invalid={invalid}
          aria-describedby={["team-id-help", returning && "team-id-replace", invalid && "team-id-error"].filter(Boolean).join(" ")}
          className="min-h-12 grow basis-62.5 rounded-lg px-3.5 font-mono text-base"
        />
        <Button type="submit" size="lg" className="rounded-lg">
          Get my suggestions
        </Button>
      </div>
      <p id="team-id-help" className="text-meta text-muted-foreground">
        Find it in the address of your Points page: fantasy.premierleague.com/entry/
        <strong>1234567</strong>/event/8. No login or password needed.
      </p>
      {invalid ? (
        <p id="team-id-error" role="alert" className="text-meta font-semibold text-destructive">
          Team ID should be 1 to 10 digits, numbers only.
        </p>
      ) : null}
      {blocked ? (
        <p role="alert" className="text-meta font-semibold text-destructive">
          This browser blocks saved site data, so your team ID can&apos;t be kept.
        </p>
      ) : null}
      {returning ? (
        <>
          <p id="team-id-replace" className="text-meta text-muted-foreground">
            A different team ID replaces the suggestions, decisions and pending moves saved in this browser.
          </p>
          <Link
            href="/dashboard"
            className="inline-flex min-h-11 items-center self-start text-sm font-semibold underline underline-offset-2"
          >
            Continue to your dashboard
          </Link>
        </>
      ) : null}
    </form>
  );
}
