import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { GEMINI_BASE } from "./llm/client";
import { CSP, gate, LOCKED_HEADERS, unlocks, withCsp } from "./site-lock";

const basic = (s: string) => "Basic " + btoa(String.fromCharCode(...new TextEncoder().encode(s)));

describe("unlocks", () => {
  it("accepts the exact user and password, including ':' and non-ASCII in the password", async () => {
    expect(await unlocks(basic("demo:pa:ss"), "demo", "pa:ss")).toBe(true);
    expect(await unlocks(basic("demo:รหัส"), "demo", "รหัส")).toBe(true);
  });

  it("trims spaces around the base64 credentials", async () => {
    expect(await unlocks("Basic   " + btoa("demo:right") + "  ", "demo", "right")).toBe(true);
  });

  it("rejects wrong, missing or malformed credentials", async () => {
    expect(await unlocks(basic("demo:wrong"), "demo", "right")).toBe(false);
    expect(await unlocks(basic("other:right"), "demo", "right")).toBe(false);
    expect(await unlocks(null, "demo", "right")).toBe(false);
    expect(await unlocks("Bearer abc", "demo", "right")).toBe(false);
    expect(await unlocks("Basic %%%", "demo", "right")).toBe(false);
    // The scheme is matched case-sensitively (RFC 7617 says case-insensitive): fails closed.
    expect(await unlocks("basic " + btoa("demo:right"), "demo", "right")).toBe(false);
  });

  it("rejects a prefix, an extension or a near miss of the right credentials", async () => {
    for (const s of ["demo:righ", "demo:rightX", "demo:right\n", "Demo:right", "demo:right:", "demo"]) {
      expect(await unlocks(basic(s), "demo", "right"), JSON.stringify(s)).toBe(false);
    }
  });

  it("rejects empty and truncated headers", async () => {
    for (const h of ["Basic ", "Basic", basic(""), basic(":"), ""]) {
      expect(await unlocks(h, "demo", "right"), JSON.stringify(h)).toBe(false);
    }
  });

  it("compares every byte of the digests, not only the first or the last", async () => {
    // Found by search: the SHA-256 of each shares one byte with that of "demo:right" (the first, then the last).
    const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));
    const [right, first, last] = await Promise.all(["demo:right", "demo:wrong130", "demo:wrong217"].map(digest));
    expect([first[0], last[31]]).toEqual([right[0], right[31]]);
    for (const s of ["demo:wrong130", "demo:wrong217"]) expect(await unlocks(basic(s), "demo", "right"), s).toBe(false);
  });

  it("fails closed when the lock is not configured", async () => {
    expect(await unlocks(basic(":"), "", "")).toBe(false);
    expect(await unlocks(basic("demo:"), "demo", undefined)).toBe(false);
    expect(await unlocks(basic(":pw"), undefined, "pw")).toBe(false);
    expect(await unlocks(basic("demo:"), "demo", "")).toBe(false);
  });
});

describe("withCsp", () => {
  it("adds the connect-src policy and keeps the status, body and other headers", async () => {
    const res = withCsp(new Response("x", { status: 201, statusText: "Created", headers: { "Cache-Control": "no-store" } }));
    expect(res.status).toBe(201);
    expect(res.statusText).toBe("Created");
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    expect(res.headers.get("Content-Security-Policy")).toBe(CSP);
    expect(await res.text()).toBe("x");
  });

  it("replaces a CSP the response already carries, so ours is the only policy", () => {
    const res = withCsp(new Response("x", { headers: { "Content-Security-Policy": "default-src *" } }));
    expect(res.headers.get("Content-Security-Policy")).toBe(CSP);
  });

  it("works on a response whose headers are immutable, as asset responses are", () => {
    const res = withCsp(Response.redirect("https://x.test/", 302));
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("https://x.test/");
    expect(res.headers.get("Content-Security-Policy")).toBe(CSP);
  });

  it("lets the browser reach only us, the Gemini host the client calls and Supabase REST (PLAN §2)", () => {
    expect(CSP).toBe(
      "connect-src 'self' https://generativelanguage.googleapis.com https://*.supabase.co; img-src 'self' data:; form-action 'self'",
    );
    expect(CSP.split("; ")[0].split(" ")).toContain(new URL(GEMINI_BASE).origin);
  });
});

describe("gate", () => {
  // The Worker's bindings: a static-assets store holding /favicon.ico only, and the OpenNext Worker behind it.
  const env = (vars: { SITE_USER?: string; SITE_PASSWORD?: string } = { SITE_USER: "demo", SITE_PASSWORD: "right" }) => {
    const ASSETS = {
      fetch: vi.fn(async (req: Request) =>
        new URL(req.url).pathname === "/favicon.ico" ? new Response("icon", { status: 200 }) : new Response(null, { status: 404 }),
      ),
    };
    const next = vi.fn<(req: Request) => Promise<Response>>(async () => new Response("page", { status: 200 }));
    return { env: { ASSETS, ...vars }, ASSETS, next };
  };
  const req = (path: string, init: RequestInit = {}, auth: string | null = basic("demo:right")) =>
    new Request(`https://fpl.test${path}`, { ...init, headers: auth ? { Authorization: auth } : {} });

  it("fails closed with 503 when either secret is missing, serving nothing", async () => {
    for (const vars of [{ SITE_USER: "demo" }, { SITE_USER: "", SITE_PASSWORD: "right" }]) {
      const { env: e, ASSETS, next } = env(vars);
      const res = await gate(req("/favicon.ico"), e, next);
      expect(res.status).toBe(503);
      expect(await res.text()).toBe("Site lock is not configured.");
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(ASSETS.fetch).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("answers 401 with the Basic challenge before touching static files or Next", async () => {
    expect(LOCKED_HEADERS).toEqual({ "WWW-Authenticate": 'Basic realm="FPL Advisor", charset="UTF-8"', "Cache-Control": "no-store" });
    for (const auth of [null, basic("demo:wrong")]) {
      const { env: e, ASSETS, next } = env();
      const res = await gate(req("/_next/static/x.js", {}, auth), e, next);
      expect(res.status).toBe(401);
      expect(res.headers.get("WWW-Authenticate")).toBe('Basic realm="FPL Advisor", charset="UTF-8"');
      expect(res.headers.get("Cache-Control")).toBe("no-store");
      expect(ASSETS.fetch).not.toHaveBeenCalled();
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("serves a GET or HEAD asset hit with the CSP, without Next", async () => {
    for (const method of ["GET", "HEAD"]) {
      const { env: e, ASSETS, next } = env();
      const res = await gate(req("/favicon.ico", { method }), e, next);
      expect(res.status).toBe(200);
      expect(res.headers.get("Content-Security-Policy")).toBe(CSP);
      expect(ASSETS.fetch).toHaveBeenCalledTimes(1);
      expect(next).not.toHaveBeenCalled();
    }
  });

  it("serves any non-404 asset answer as is, a redirect included", async () => {
    const { env: e, next } = env();
    e.ASSETS.fetch.mockResolvedValueOnce(Response.redirect("https://fpl.test/dashboard/", 307));
    const res = await gate(req("/dashboard"), e, next);
    expect(res.status).toBe(307);
    expect(res.headers.get("Content-Security-Policy")).toBe(CSP);
    expect(next).not.toHaveBeenCalled();
  });

  it("falls through to Next on an asset miss, with the CSP", async () => {
    const { env: e, ASSETS, next } = env();
    const r = req("/dashboard");
    const res = await gate(r, e, next);
    expect(ASSETS.fetch).toHaveBeenCalledTimes(1);
    expect(next).toHaveBeenCalledExactlyOnceWith(r);
    expect(await res.text()).toBe("page");
    expect(res.headers.get("Content-Security-Policy")).toBe(CSP);
  });

  it("sends any other method straight to Next with its body unread, never to the assets", async () => {
    for (const method of ["POST", "PUT", "PATCH", "DELETE", "OPTIONS"]) {
      const { env: e, ASSETS, next } = env();
      const r = req("/api/suggest", { method, body: '{"trigger":"initial"}' });
      const res = await gate(r, e, next);
      expect(ASSETS.fetch, method).not.toHaveBeenCalled();
      expect(next).toHaveBeenCalledExactlyOnceWith(r);
      expect(r.bodyUsed).toBe(false);
      expect(res.headers.get("Content-Security-Policy")).toBe(CSP);
    }
  });
});

describe("wrangler.jsonc", () => {
  it("routes every request, static files included, through worker.ts", () => {
    // JSONC: its comments sit on lines of their own, and no string holds "//".
    const text = readFileSync(new URL("../wrangler.jsonc", import.meta.url), "utf8").replace(/^\s*\/\/.*$/gm, "");
    const config = JSON.parse(text);
    expect(config.main).toBe("worker.ts");
    expect(config.assets).toMatchObject({ binding: "ASSETS", run_worker_first: true });
  });
});
