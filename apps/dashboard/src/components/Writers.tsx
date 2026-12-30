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
      <button
        type="button"
        onClick={() => void connect()}
        disabled={busy}
        className="min-h-11 rounded-lg bg-neutral-800 px-3 text-sm font-medium text-neutral-100 hover:bg-neutral-700 disabled:opacity-50"
      >
        {again ? "Connect again" : "Connect"}
      </button>
      {error && <span role="alert" className="text-red-300">{error}</span>}
    </>
  );
}

/** Logo shapes from Simple Icons, for the networks you connect an account to. */
const LOGOS: Record<string, { background: string; path: string }> = {
  Threads: { background: "bg-black", path: "M12.186 24h-.007c-3.581-.024-6.334-1.205-8.184-3.509C2.35 18.44 1.5 15.586 1.472 12.01v-.017c.03-3.579.879-6.43 2.525-8.482C5.845 1.205 8.6.024 12.18 0h.014c2.746.02 5.043.725 6.826 2.098 1.677 1.29 2.858 3.13 3.509 5.467l-2.04.569c-1.104-3.96-3.898-5.984-8.304-6.015-2.91.022-5.11.936-6.54 2.717C4.307 6.504 3.616 8.914 3.589 12c.027 3.086.718 5.496 2.057 7.164 1.43 1.783 3.631 2.698 6.54 2.717 2.623-.02 4.358-.631 5.8-2.045 1.647-1.613 1.618-3.593 1.09-4.798-.31-.71-.873-1.3-1.634-1.75-.192 1.352-.622 2.446-1.284 3.272-.886 1.102-2.14 1.704-3.73 1.79-1.202.065-2.361-.218-3.259-.801-1.063-.689-1.685-1.74-1.752-2.964-.065-1.19.408-2.285 1.33-3.082.88-.76 2.119-1.207 3.583-1.291a13.853 13.853 0 0 1 3.02.142c-.126-.742-.375-1.332-.75-1.757-.513-.586-1.308-.883-2.359-.89h-.029c-.844 0-1.992.232-2.721 1.32L7.734 7.847c.98-1.454 2.568-2.256 4.478-2.256h.044c3.194.02 5.097 1.975 5.287 5.388.108.046.216.094.321.142 1.49.7 2.58 1.761 3.154 3.07.797 1.82.871 4.79-1.548 7.158-1.85 1.81-4.094 2.628-7.277 2.65Zm1.003-11.69c-.242 0-.487.007-.739.021-1.836.103-2.98.946-2.916 2.143.067 1.256 1.452 1.839 2.784 1.767 1.224-.065 2.818-.543 3.086-3.71a10.5 10.5 0 0 0-2.215-.221z" },
  LinkedIn: { background: "bg-[#0a66c2]", path: "M20.447 20.452h-3.554v-5.569c0-1.328-.027-3.037-1.852-3.037-1.853 0-2.136 1.445-2.136 2.939v5.667H9.351V9h3.414v1.561h.046c.477-.9 1.637-1.85 3.37-1.85 3.601 0 4.267 2.37 4.267 5.455v6.286zM5.337 7.433c-1.144 0-2.063-.926-2.063-2.065 0-1.138.92-2.063 2.063-2.063 1.14 0 2.064.925 2.064 2.063 0 1.139-.925 2.065-2.064 2.065zm1.782 13.019H3.555V9h3.564v11.452zM22.225 0H1.771C.792 0 0 .774 0 1.729v20.542C0 23.227.792 24 1.771 24h20.451C23.2 24 24 23.227 24 22.271V1.729C24 .774 23.2 0 22.222 0h.003z" },
};

/** Decoration: the network's name is always written next to it. Shows nothing for a job, like Posts. */
function Logo({ name }: { name: string }) {
  const logo = LOGOS[name];
  if (!logo) return null;
  return (
    <span aria-hidden="true" className={`flex size-7 shrink-0 items-center justify-center rounded-md border border-white/20 ${logo.background}`}>
      <svg viewBox="0 0 24 24" className="size-3.5 fill-white"><path d={logo.path} /></svg>
    </span>
  );
}

const isFine = (w: WriterStatus) => w.on && !w.problem;

function Line({ w }: { w: WriterStatus }) {
  const fine = isFine(w);
  return (
    <li className={`flex flex-wrap items-center gap-3 px-4 py-3 ${fine ? "text-neutral-400" : "text-amber-300"}`}>
      <Logo name={w.name} />
      <p className="min-w-0 flex-1 basis-48">
        <span aria-hidden="true" className={fine ? "text-emerald-400" : undefined}>{w.on ? "●" : "○"}</span>{" "}
        <span className="font-medium">{w.name}: {w.on ? "on" : "off"}.</span> {w.detail}
        {w.problem && ` Last try failed ${when.format(new Date(w.problem.at))}: ${w.problem.message}`}
      </p>
      {w.connectPath && <ConnectButton path={w.connectPath} again={w.on} />}
    </li>
  );
}

/**
 * What's running, kept short so the queue stays near the top. A line that's off, or whose
 * last try failed, always shows and says what's wrong, so a wrong key shows here and not
 * only in Render's logs. The ones that are fine fold into one line you can open.
 */
export function Writers({ writers }: { writers: WriterStatus[] }) {
  const fine = writers.filter(isFine);
  const needsYou = writers.filter((w) => !isFine(w));
  return (
    <section className="mt-4 space-y-3 text-sm" aria-label="What's running">
      {needsYou.length > 0 && (
        <div>
          <h2 className="mb-2 text-base font-semibold text-amber-300">
            {needsYou.length === 1 ? "1 thing needs you" : `${needsYou.length} things need you`}
          </h2>
          <ul className="divide-y divide-neutral-800 rounded-xl border border-amber-300/50 bg-neutral-900">
            {needsYou.map((w) => <Line key={w.name} w={w} />)}
          </ul>
        </div>
      )}
      {fine.length > 0 && (
        <details className="group rounded-xl bg-neutral-900">
          <summary className="flex min-h-13 cursor-pointer list-none items-center gap-2 rounded-xl px-4 py-2 font-medium [&::-webkit-details-marker]:hidden">
            {fine.map((w) => <Logo key={w.name} name={w.name} />)}
            <span className="flex-1">{needsYou.length === 0 ? "Everything's running" : `${fine.length} running fine`}</span>
            <svg aria-hidden="true" viewBox="0 0 24 24" className="size-4.5 shrink-0 fill-none stroke-neutral-400 stroke-2 group-open:rotate-180">
              <path d="M6 9l6 6 6-6" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </summary>
          <ul className="divide-y divide-neutral-800 border-t border-neutral-800">
            {fine.map((w) => <Line key={w.name} w={w} />)}
          </ul>
        </details>
      )}
    </section>
  );
}
