import { useCallback, useEffect, useMemo, useState } from "react";
import { APP_NAME, type QueueItem, type Status, type WriterStatus } from "@hexxo/shared";
import { fetchQueue, fetchStatus, moveItem } from "./api";
import { supabase } from "./auth";
import { FounderStory } from "./components/FounderStory";
import { QueueCard } from "./components/QueueCard";
import { Writers } from "./components/Writers";

type QueueTab = "review" | "approved" | "all";
type Tab = QueueTab | "story";
const TABS: { id: QueueTab; label: string; match: (s: Status) => boolean }[] = [
  { id: "review", label: "To review", match: (s) => s === "pending" || s === "failed" || s === "revising" },
  { id: "approved", label: "Approved", match: (s) => s === "approved" || s === "handed_off" },
  { id: "all", label: "All", match: () => true },
];
const NAV: { id: Tab; label: string }[] = [...TABS, { id: "story", label: "Founder story" }];

export default function App() {
  const [items, setItems] = useState<QueueItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("review");

  const load = useCallback(() => {
    fetchQueue()
      .then((data) => { setItems(data); setError(null); })
      .catch((e: Error) => setError(e.message));
  }, []);

  useEffect(load, [load]);

  // While the writer redoes a post, look for the new version, so it shows up without a refresh.
  const rewriting = items?.some((i) => i.status === "revising") ?? false;
  useEffect(() => {
    if (!rewriting) return;
    const timer = setInterval(load, 10_000);
    return () => clearInterval(timer);
  }, [rewriting, load]);

  const [writers, setWriters] = useState<WriterStatus[] | null>(null);
  // If this fails, the queue fails the same way and its message already says why.
  useEffect(() => { fetchStatus().then(setWriters).catch(() => {}); }, []);

  // Replace the one item the server returned, rather than refetching the list.
  const onMove = useCallback(async (id: string, to: Status, note?: string) => {
    const updated = await moveItem(id, to, note);
    setItems((prev) => prev?.map((i) => (i.id === id ? updated : i)) ?? null);
  }, []);

  const counts = useMemo(
    () => Object.fromEntries(TABS.map((t) => [t.id, items?.filter((i) => t.match(i.status)).length ?? 0])),
    [items],
  );
  const active = TABS.find((t) => t.id === tab);
  const visible = active ? items?.filter((i) => active.match(i.status)) ?? [] : [];

  return (
    <main className="mx-auto min-h-screen max-w-2xl md:max-w-5xl bg-neutral-950 px-4 py-6 text-neutral-100">
      <header className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">{APP_NAME}</h1>
          <p className="mt-1 text-sm text-neutral-400">Approval queue. Nothing goes out without your yes.</p>
        </div>
        {supabase && (
          <button
            onClick={() => void supabase?.auth.signOut()}
            className="min-h-11 rounded-lg px-3 py-2 text-sm text-neutral-400 hover:bg-neutral-900 hover:text-neutral-100"
          >
            Sign out
          </button>
        )}
      </header>

      {writers && <Writers writers={writers} />}

      {/* Wraps on phones: four tabs don't fit in one row at 360px. */}
      <nav className="mt-5 flex flex-wrap gap-1 rounded-lg bg-neutral-900 p-1" aria-label="Views">
        {NAV.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={`min-h-11 flex-1 whitespace-nowrap rounded-md px-2 py-2 text-sm ${tab === t.id ? "bg-neutral-800 font-medium text-neutral-100" : "text-neutral-400"}`}
          >
            {t.label}{t.id in counts && <> <span className="text-neutral-500">{counts[t.id]}</span></>}
          </button>
        ))}
      </nav>

      {tab === "story" ? <FounderStory /> : <section className="mt-4 space-y-3">
        {error && (
          <p className="rounded-lg bg-red-500/10 p-3 text-sm text-red-300" role="alert">
            Couldn't load the queue: {error}{" "}
            <button className="underline" onClick={load}>Try again</button>
          </p>
        )}
        {!items && !error && <p className="text-sm text-neutral-500">Loading…</p>}
        {items && visible.length === 0 && (
          <p className="rounded-lg border border-dashed border-neutral-800 p-6 text-center text-sm text-neutral-500">
            {tab === "review" ? "All caught up. Nothing waiting for you." : "Nothing here yet."}
          </p>
        )}
        {visible.map((item) => <QueueCard key={item.id} item={item} onMove={onMove} />)}
      </section>}
    </main>
  );
}
