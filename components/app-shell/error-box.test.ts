import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError, post, toLoadError } from "./error-box";

const CONNECTION = "Couldn’t reach the server. Check your connection.";
const SERVER = "Something went wrong. Try again.";

afterEach(() => vi.unstubAllGlobals());

describe("post", () => {
  it("sends the body as JSON and resolves the route's answer", async () => {
    const fetch = vi.fn(async () => Response.json({ gw: 8 }));
    vi.stubGlobal("fetch", fetch);
    expect(await post("/api/manager/state", { teamId: "1234567", pending: [] })).toEqual({ gw: 8 });
    expect(fetch).toHaveBeenCalledWith("/api/manager/state", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"teamId":"1234567","pending":[]}',
    });
  });

  it("rejects with the status and the route's error text, never the request body", async () => {
    vi.stubGlobal("fetch", async () => Response.json({ error: "FPL is busy, try again", code: "fpl_busy" }, { status: 503 }));
    const busy = await post("/api/manager/state", { teamId: "1234567", pending: [] }).catch((e) => e);
    expect(busy).toBeInstanceOf(HttpError);
    expect(busy).toMatchObject({ status: 503, message: "FPL is busy, try again" });

    // A proxy's HTML page, or an error that isn't text, leaves the message empty for toLoadError to fill.
    vi.stubGlobal("fetch", async () => new Response("<html>Bad gateway</html>", { status: 502 }));
    expect(await post("/api/suggest", {}).catch((e) => e)).toMatchObject({ status: 502, message: "" });
    vi.stubGlobal("fetch", async () => Response.json({ error: { teamId: "1234567" } }, { status: 400 }));
    expect(await post("/api/suggest", {}).catch((e) => e)).toMatchObject({ status: 400, message: "" });
  });
});

describe("toLoadError", () => {
  it("says the server couldn't be reached when the fetch itself failed", () => {
    expect(toLoadError(new TypeError("fetch failed"))).toEqual({ status: 0, message: CONNECTION });
    // supabase-js reports its own failed fetch as an error object with an empty code.
    expect(toLoadError({ message: "TypeError: Failed to fetch", details: "", hint: "", code: "" })).toEqual({
      status: 0,
      message: CONNECTION,
    });
    expect(toLoadError(null)).toEqual({ status: 0, message: CONNECTION }); // a bare rejection never crashes the box
  });

  it("keeps the route's 404 and 503 text, with a fallback when there is none", () => {
    expect(toLoadError(new HttpError(404, ""))).toEqual({ status: 404, message: "Team not found — check your team ID" });
    const noPicks = "This team has no picks yet — come back after its first deadline";
    expect(toLoadError(new HttpError(404, noPicks))).toEqual({ status: 404, message: noPicks });
    expect(toLoadError(new HttpError(503, ""))).toEqual({ status: 503, message: "FPL is busy, try again" });
    const catchingUp = "Game data is catching up with the deadline, try again in a few minutes";
    expect(toLoadError(new HttpError(503, catchingUp))).toEqual({ status: 503, message: catchingUp });
  });

  it("shows a generic message for any other status, whatever the route said", () => {
    expect(toLoadError(new HttpError(400, "Bad request: teamId"))).toEqual({ status: 400, message: SERVER });
    expect(toLoadError(new HttpError(500, "Something went wrong"))).toEqual({ status: 500, message: SERVER });
  });

  it("calls a Supabase error the server answered with a server error, not a lost connection", () => {
    // A missing anon GRANT (PLAN risk 5), and a proxy's non-JSON 5xx page.
    const denied = { code: "42501", details: null, hint: null, message: "permission denied for table player_gw_stats" };
    expect(toLoadError(denied)).toEqual({ status: 500, message: SERVER });
    expect(toLoadError({ message: "<html>502 Bad Gateway</html>" })).toEqual({ status: 500, message: SERVER });
  });
});
