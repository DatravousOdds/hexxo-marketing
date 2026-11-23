import { useEffect, useState } from "react";
import { APP_NAME } from "@hexxo/shared";

type Health = { ok: boolean; app: string };

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Round trip to the server proves dashboard -> proxy -> Express works.
  useEffect(() => {
    fetch("/api/health")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`HTTP ${r.status}`))))
      .then(setHealth)
      .catch((e: Error) => setError(e.message));
  }, []);

  return (
    <main className="min-h-screen bg-neutral-950 p-6 text-neutral-100">
      <h1 className="text-2xl font-semibold">{APP_NAME}</h1>
      <p className="mt-2 text-sm text-neutral-400">
        Server:{" "}
        {error ? (
          <span className="text-red-400">unreachable ({error})</span>
        ) : health ? (
          <span className="text-emerald-400">ok</span>
        ) : (
          "checking…"
        )}
      </p>
    </main>
  );
}
