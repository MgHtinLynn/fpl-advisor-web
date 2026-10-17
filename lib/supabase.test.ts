// The browser client exists only when both public env vars are set (at build time in the app).
import { afterEach, describe, expect, it, vi } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("supabase", () => {
  it("is a client with both env vars and null without the URL or the key", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.resetModules();
    expect((await import("./supabase")).supabase).toBeNull();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://db.example.supabase.co");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
    vi.resetModules();
    expect((await import("./supabase")).supabase).toHaveProperty("from");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "");
    vi.resetModules();
    expect((await import("./supabase")).supabase).toBeNull();
  });
});
