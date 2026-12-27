import { useEffect, useRef, useState } from "react";
import { deliveryOf, type Kind, type QueueItem, type Status } from "@hexxo/shared";
import { ownerActions, type Action } from "./actions";
import { copyText, preview } from "./preview";
import { PostPicture } from "./PostPicture";

const STATUS_STYLE: Record<Status, string> = {
  pending: "bg-amber-500/15 text-amber-300",
  revising: "bg-sky-500/15 text-sky-300",
  approved: "bg-emerald-500/15 text-emerald-300",
  publishing: "bg-emerald-500/15 text-emerald-300",
  posted: "bg-neutral-500/20 text-neutral-300",
  failed: "bg-red-500/15 text-red-300",
  handed_off: "bg-violet-500/15 text-violet-300",
  rejected: "bg-neutral-500/20 text-neutral-400",
  expired: "bg-neutral-500/20 text-neutral-400",
};

const TONE: Record<Action["tone"], string> = {
  primary: "bg-emerald-500 text-neutral-950 hover:bg-emerald-400",
  neutral: "bg-neutral-800 text-neutral-100 hover:bg-neutral-700",
  danger: "bg-neutral-800 text-red-300 hover:bg-red-950",
};

/** What the Copy button gives you, when it isn't a post. */
const COPY_LABEL: Partial<Record<Kind, string>> = { email: "Copy email", clip: "Copy caption", page: "Copy page" };

const slotFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short", month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});

/** How many words of a new version appear one by one. The rest follows together, so a long guide doesn't keep you waiting. */
const REVEAL_WORDS = 30;
const REVEAL_STEP_MS = 40;

/** Text whose words come into focus one after another. Plays once, when it's first put on the page. */
function Reveal({ text }: { text: string }) {
  const words = text.split(/(?<=\s)(?=\S)/); // each word keeps the spaces and line breaks after it
  const parts = [...words.slice(0, REVEAL_WORDS), words.slice(REVEAL_WORDS).join("")];
  return parts.map((part, i) => (
    <span key={i} className="reveal-word" style={{ animationDelay: `${i * REVEAL_STEP_MS}ms` }}>{part}</span>
  ));
}

type Props = {
  item: QueueItem;
  onMove: (id: string, to: Status, note?: string) => Promise<void>;
};

export function QueueCard({ item, onMove }: Props) {
  const [noteFor, setNoteFor] = useState<Action | null>(null);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const [firstRevision] = useState(item.revision); // so only a version that arrives while you're looking is revealed
  const bodyRef = useRef<HTMLParagraphElement>(null);

  const p = preview(item.content);
  const actions = ownerActions(item.status);
  const thinking = item.status === "revising";
  const thinkingText = thinking ? "thinking-text" : "";

  // Whether the text runs past 12 lines depends on the card's width, so ask the browser, and again whenever the width changes.
  useEffect(() => {
    const el = bodyRef.current;
    if (!el || open) return; // opened, there's no limit to measure against
    // +1: both heights are rounded, so at some zoom and font sizes exactly 12 lines read 1px over. Real overflow is a whole line.
    const observer = new ResizeObserver(() => setLong(el.scrollHeight > el.clientHeight + 1));
    observer.observe(el);
    return () => observer.disconnect();
  }, [open, p.body]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(copyText(item.content));
      setCopied(true);
    } catch {
      setOpen(true); // so "the text above" is all of it
      setError("Couldn't copy. Select the text above and copy it instead.");
    }
  }

  async function run(action: Action, text?: string) {
    setBusy(true);
    setError(null);
    try {
      await onMove(item.id, action.to, text);
      setNoteFor(null);
      setNote("");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <article className={`rounded-xl border border-neutral-800 bg-neutral-900 p-4 ${thinking ? "thinking-card" : ""}`}>
      <header className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold uppercase tracking-wide text-neutral-200">{item.channel}</span>
        <span className="text-neutral-500">·</span>
        <time className="text-neutral-400" dateTime={item.scheduledFor}>
          {slotFormat.format(new Date(item.scheduledFor))}
        </time>
        {deliveryOf(item.kind, item.channel) === "handoff" && (
          <span className="rounded bg-neutral-800 px-1.5 py-0.5 text-neutral-400" title="You post this one yourself">
            hand-off
          </span>
        )}
        <span className={`ml-auto rounded px-2 py-0.5 font-medium ${STATUS_STYLE[item.status]}`}>
          {item.status.replace("_", " ")}
        </span>
      </header>

      <div className="md:flex md:gap-6">
        {item.content.kind === "post" && item.content.picture && (
          <PostPicture
            id={item.id} picture={item.content.picture} version={item.fingerprint}
            fileName={`${item.channel}-${item.scheduledFor.slice(0, 10)}.jpg`}
            thinking={thinking}
          />
        )}
        <div className="min-w-0 flex-1 wrap-anywhere md:flex md:flex-col">
          {p.title && <h2 className={`mt-3 text-sm font-semibold text-neutral-100 ${thinkingText}`}>{p.title}</h2>}
          {/* Closed, max-h-60 (240px) is 12 lines of text-sm. The rest is clipped, not removed, so screen readers still read it all. */}
          <p
            ref={bodyRef}
            id={`body-${item.id}`}
            className={`relative mt-2 whitespace-pre-wrap md:first:mt-3 text-sm text-neutral-200 ${thinkingText} ${open ? "" : "max-h-60 overflow-hidden"}`}
          >
            {item.revision > firstRevision ? <Reveal key={item.revision} text={p.body} /> : p.body}
            {long && !open && (
              <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-linear-to-b from-transparent to-neutral-900" />
            )}
          </p>
          {long && (
            <button
              type="button"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
              aria-controls={`body-${item.id}`}
              className={`mt-2 inline-flex min-h-11 self-start items-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium ${TONE.neutral}`}
            >
              {open ? "Show less" : "View all"}
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={`size-4 ${open ? "rotate-180" : ""}`}>
                <path d="M6 9l6 6 6-6" />
              </svg>
            </button>
          )}
          {p.extra && <p className={`mt-2 text-xs text-neutral-500 ${thinkingText}`}>{p.extra}</p>}

          <p className="mt-3 text-xs text-neutral-500">
            {item.agent} agent · revision {item.revision}
            {item.media.length > 0 && ` · ${item.media.length} media`}
          </p>
          {/* Always on the page, so screen readers announce the message when it appears. */}
          <div role="status">
            {thinking && (
              <div className="mt-3 rounded-lg bg-violet-500/10 p-3 text-violet-200">
                <p className="flex items-center gap-2 text-sm font-medium">
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="thinking-spark size-4.5 shrink-0 text-violet-300">
                    <path d="M12 1.5c1 6.2 4.3 9.5 10.5 10.5-6.2 1-9.5 4.3-10.5 10.5-1-6.2-4.3-9.5-10.5-10.5 6.2-1 9.5-4.3 10.5-10.5z" />
                  </svg>
                  <span className="thinking-text thinking-label">Rewriting from your note…</span>
                </p>
                {item.editNote && <p className="mt-1 text-xs">Your note: “{item.editNote}”</p>}
              </div>
            )}
          </div>
          {item.status === "handed_off" && !item.lastError && (
            <p className="mt-2 rounded bg-violet-500/10 p-2 text-xs text-violet-200">Your turn: post, send or set this up yourself, then press Mark posted.</p>
          )}
          {item.status === "handed_off" && (
            <button
              type="button"
              onClick={() => void copy()}
              className={`mt-2 min-h-11 self-start rounded-lg px-3 py-2 text-sm font-medium ${TONE.neutral}`}
            >
              <span aria-live="polite">{copied ? "Copied" : (COPY_LABEL[item.kind] ?? "Copy post")}</span>
            </button>
          )}
          {item.lastError && (
            <p className="mt-2 rounded bg-amber-500/10 p-2 text-xs text-amber-200">
              {item.status === "failed" ? "Couldn't post: " : ""}{item.lastError}
            </p>
          )}
          {item.status === "posted" && item.externalUrl && (
            <a href={item.externalUrl} target="_blank" rel="noreferrer" className="mt-2 inline-flex min-h-11 self-start items-center text-sm text-emerald-300 underline">View post</a>
          )}
          {item.status === "rejected" && item.rejectReason && (
            <p className="mt-2 text-xs text-neutral-500">Rejected: {item.rejectReason}</p>
          )}

          {noteFor ? (
            <form
              className="mt-3 space-y-2"
              onSubmit={(e) => { e.preventDefault(); void run(noteFor, note); }}
            >
              <label className="block text-xs text-neutral-400" htmlFor={`note-${item.id}`}>
                {noteFor.needsNote === "required" ? "What should change?" : "Reason (optional)"}
              </label>
              <textarea
                id={`note-${item.id}`}
                className="w-full rounded-lg border border-neutral-700 bg-neutral-950 p-2 text-base text-neutral-100 sm:text-sm"
                rows={3}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                required={noteFor.needsNote === "required"}
                autoFocus
              />
              <div className="flex gap-2">
                <button type="submit" disabled={busy} className={`min-h-11 rounded-lg px-3 py-2 text-sm font-medium ${TONE[noteFor.tone]}`}>
                  {noteFor.label}
                </button>
                <button type="button" disabled={busy} onClick={() => setNoteFor(null)} className={`min-h-11 rounded-lg px-3 py-2 text-sm ${TONE.neutral}`}>
                  Cancel
                </button>
              </div>
            </form>
          ) : (
            actions.length > 0 && (
              <div className="flex flex-wrap gap-2 pt-4 md:mt-auto">
                {actions.map((a) => (
                  <button
                    key={a.to}
                    disabled={busy}
                    onClick={() => (a.needsNote ? setNoteFor(a) : void run(a))}
                    className={`min-h-11 flex-1 rounded-lg px-3 py-2 text-sm font-medium disabled:opacity-50 ${TONE[a.tone]}`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )
          )}
          {error && <p className="mt-2 text-xs text-red-300" role="alert">{error}</p>}
        </div>
      </div>
    </article>
  );
}
