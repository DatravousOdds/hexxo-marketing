import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { APP_NAME } from "@hexxo/shared";
import { supabase } from "../auth";

/** Shows the dashboard only when you're signed in. Without sign-in set up (sample data), shows it straight away. */
export function AuthGate({ children }: { children: ReactNode }) {
  // undefined: still checking for a saved sign-in. null: signed out.
  const [session, setSession] = useState<Session | null | undefined>(supabase ? undefined : null);

  useEffect(() => {
    if (!supabase) return;
    void supabase.auth.getSession().then(({ data }) => setSession(data.session));
    const { data } = supabase.auth.onAuthStateChange((_event, next) => setSession(next));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!supabase) return <>{children}</>;
  if (session === undefined) return <p className="p-6 text-sm text-neutral-500">Loading…</p>;
  if (!session) return <SignIn />;
  return <>{children}</>;
}

function SignIn() {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function send(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    // shouldCreateUser: false, so a link only goes to an account you created in Supabase.
    const { error } = await supabase!.auth.signInWithOtp({
      email,
      options: { shouldCreateUser: false, emailRedirectTo: window.location.origin },
    });
    setBusy(false);
    if (error) setError(error.message);
    else setSent(true);
  }

  return (
    <main className="mx-auto min-h-screen max-w-sm bg-neutral-950 px-4 py-16 text-neutral-100">
      <h1 className="text-xl font-semibold">{APP_NAME}</h1>
      {sent ? (
        <p className="mt-4 text-sm text-neutral-300" role="status">
          Check {email} for a sign-in link. Open it in this browser and you'll land back here, signed in.
        </p>
      ) : (
        <form className="mt-6 space-y-3" onSubmit={(e) => void send(e)}>
          <label className="block text-sm text-neutral-300" htmlFor="email">Email</label>
          <input
            id="email"
            type="email"
            required
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-neutral-950 p-2 text-base text-neutral-100 sm:text-sm"
          />
          <button
            type="submit"
            disabled={busy}
            className="min-h-11 w-full rounded-lg bg-emerald-500 px-3 py-2 text-sm font-medium text-neutral-950 hover:bg-emerald-400 disabled:opacity-50"
          >
            {busy ? "Sending…" : "Email me a sign-in link"}
          </button>
          {error && <p className="text-xs text-red-300" role="alert">{error}</p>}
        </form>
      )}
    </main>
  );
}
