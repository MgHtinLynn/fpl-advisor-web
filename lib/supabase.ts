import { createClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

// Read-only browser client (publishable key, RLS read_all). Null until both env vars are set at build time,
// so callers fall back to sample data instead of throwing. Literal process.env reads: Next inlines only these.
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

export const supabase = url && key ? createClient<Database>(url, key, { auth: { persistSession: false } }) : null;
