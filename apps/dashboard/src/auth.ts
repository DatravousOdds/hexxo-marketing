import { createClient } from "@supabase/supabase-js";

// The publishable key is Supabase's public key, made to ship in browsers. It can
// send sign-in links but can't read the queue: those tables are locked against it.
const url = import.meta.env.VITE_SUPABASE_URL;
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

/** null when sign-in isn't set up: the server is then running on sample data with login off. */
export const supabase = url && key ? createClient(url, key) : null;

/** The current sign-in to send with each request, refreshed by Supabase when it's near expiry. */
export async function accessToken(): Promise<string | null> {
  if (!supabase) return null;
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token ?? null;
}
