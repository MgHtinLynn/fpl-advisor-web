// HTTP Basic lock for the whole deployed site (an academic demo, not user accounts).
// Credentials are the Worker secrets SITE_USER and SITE_PASSWORD; see worker.ts.

export const LOCKED_HEADERS = {
  "WWW-Authenticate": 'Basic realm="FPL Advisor", charset="UTF-8"',
  "Cache-Control": "no-store",
};

const sha256 = async (s: string) =>
  new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(s)));

/** True only when the Authorization header carries exactly user:password. Fails closed when either is unset. */
export async function unlocks(header: string | null, user?: string, password?: string): Promise<boolean> {
  if (!user || !password || !header?.startsWith("Basic ")) return false;
  let given: string;
  try {
    given = new TextDecoder().decode(Uint8Array.from(atob(header.slice(6).trim()), (c) => c.charCodeAt(0)));
  } catch {
    return false;
  }
  // Compare fixed-length digests in constant time, so the check leaks neither length nor matching prefix.
  const [a, b] = await Promise.all([sha256(given), sha256(`${user}:${password}`)]);
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
