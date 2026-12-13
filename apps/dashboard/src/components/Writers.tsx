import { useState } from "react";
import type { WriterStatus } from "@hexxo/shared";
import { startConnect } from "../api";

const when = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

/** Sends you to the network's own Allow page; it sends you back here once you've allowed it. */
function ConnectButton({ path, again }: { path: string; again: boolean }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function connect() {
    setBusy(true);
    setError(null);
    try {
      window.location.assign(await startConnect(path));
    } catch (e) {
      setError((e as Error).message);
      setBusy(false);
    }
  }

  return (
    <>
      {" "}
      <button
        type="button"
        onClick={() => void connect()}
        disabled={busy}
        className="min-h-11 rounded-lg bg-neutral-800 px-3 text-sm font-medium text-neutral-100 hover:bg-neutral-700 disabled:opacity-50"
      >
        {again ? "Connect again" : "Connect"}
      </button>
      {error && <span role="alert" className="ml-2 text-red-300">{error}</span>}
    </>
  );
}

/**
 * Which writers are on. One that's off, or whose last try failed, is in amber and says
 * what's wrong, so a wrong key shows here and not only in Render's logs. A network that
 * needs your account gets a Connect button.
 */
export function Writers({ writers }: { writers: WriterStatus[] }) {
  return (
    <ul className="mt-4 space-y-1 text-sm" aria-label="What's running">
      {writers.map((w) => {
        const fine = w.on && !w.problem;
        return (
          <li key={w.name} className={fine ? "text-neutral-400" : "text-amber-300"}>
            <span aria-hidden="true" className={fine ? "text-emerald-400" : undefined}>{w.on ? "●" : "○"}</span>{" "}
            <span className="font-medium">{w.name}: {w.on ? "on" : "off"}.</span> {w.detail}
            {w.problem && ` Last try failed ${when.format(new Date(w.problem.at))}: ${w.problem.message}`}
            {w.connectPath && <ConnectButton path={w.connectPath} again={w.on} />}
          </li>
        );
      })}
    </ul>
  );
}
