// Our routes' POST helper and the load-error box, shared by the Dashboard and History.
import Link from "next/link";
import { Button } from "@/components/ui/button";

export type LoadError = { status: number; message: string };

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** POST to our own routes. A failure carries the status and the route's `error` text, never the request body. */
export async function post<T>(url: string, body: unknown): Promise<T> {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new HttpError(res.status, typeof data?.error === "string" ? data.error : "");
  return data as T;
}

const SERVER_ERROR = "Something went wrong. Try again.";

export function toLoadError(e: unknown): LoadError {
  // supabase-js hands back plain { message, code } objects, not Errors, with code "" when its own fetch failed; any
  // other one is the server's answer (its status isn't on the object).
  const db = typeof e === "object" && e != null && !(e instanceof Error) && "message" in e;
  if (db && (e as { code?: unknown }).code !== "") return { status: 500, message: SERVER_ERROR };
  if (!(e instanceof HttpError)) return { status: 0, message: "Couldn’t reach the server. Check your connection." };
  // 404 (no such team, or no picks yet) and 503 (FPL busy, game data not loaded, season over) carry readable text from the route.
  if (e.status === 404) return { status: 404, message: e.message || "Team not found — check your team ID" };
  if (e.status === 503) return { status: 503, message: e.message || "FPL is busy, try again" };
  return { status: e.status, message: SERVER_ERROR };
}

export function ErrorBox({ error, busy, onRetry }: { error: LoadError; busy: boolean; onRetry: () => void }) {
  return (
    <div
      role="alert"
      className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-xl border border-danger-border bg-danger-subtle px-4.5 py-3.5"
    >
      <p className="grow basis-80 text-sm font-semibold text-danger-ink">{error.message}</p>
      {error.status === 404 ? (
        <Link href="/" className="inline-flex min-h-11 items-center px-1 text-sm font-semibold">
          Check your team ID
        </Link>
      ) : (
        <Button variant="outline" onClick={onRetry}>
          {busy ? "Retrying…" : "Retry"}
        </Button>
      )}
    </div>
  );
}
