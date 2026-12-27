import { useCallback, useEffect, useState } from "react";
import { CAPTION_LIMITS } from "@hexxo/shared";
import { useDictation } from "./useDictation";

// Kept in this browser, so switching tabs or reloading doesn't lose a story you spent ten minutes telling.
const SAVED = "hexxo.founderStory";
const LIMIT = CAPTION_LIMITS.linkedin!;

/** Adds a spoken phrase to the end of the story, with a space if it needs one. */
const addTo = (story: string, words: string) => (!story || /\s$/.test(story) ? story + words : `${story} ${words}`);

/** Your founder story for LinkedIn. Until the page is connected, you copy it and post it yourself. */
export function FounderStory() {
  const [text, setText] = useState(() => localStorage.getItem(SAVED) ?? "");
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    localStorage.setItem(SAVED, text);
    setCopied(false);
  }, [text]);

  const addWords = useCallback((words: string) => setText((story) => addTo(story, words)), []);
  const { supported, listening, heard, error: micError, start, stop } = useDictation(addWords);

  // Hold ⌘D to talk, only while this tab is open; elsewhere ⌘D still bookmarks.
  useEffect(() => {
    if (!supported) return;
    // A held key repeats its press many times a second. Only the first starts, or every time the browser
    // stopped listening, the next repeat would start it again and the mic would flicker.
    let holding = false;
    const down = (e: KeyboardEvent) => {
      if (!e.metaKey || e.key.toLowerCase() !== "d") return;
      e.preventDefault(); // otherwise the browser bookmarks the page
      if (holding) return;
      holding = true;
      start();
    };
    const release = () => {
      holding = false;
      stop();
    };
    // A Mac doesn't report letting go of D while ⌘ is still held, so letting go of either one stops.
    const up = (e: KeyboardEvent) => { if (e.key === "Meta" || e.key.toLowerCase() === "d") release(); };
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", release); // switching apps mid-hold would leave the mic on
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", release);
    };
  }, [supported, start, stop]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setError(null);
    } catch {
      setError("Couldn't copy. Select the text and copy it instead.");
    }
  }

  const over = text.length > LIMIT;
  return (
    <article className="mt-4 rounded-xl border border-neutral-800 bg-neutral-900 p-4">
      <header className="flex flex-wrap items-center gap-2 text-xs">
        <span className="font-semibold uppercase tracking-wide text-neutral-200">LinkedIn</span>
        <span className="text-neutral-500">·</span>
        <span className="text-neutral-400">Founder story</span>
        <span className="ml-auto rounded bg-violet-500/10 px-2 py-0.5 text-violet-200">You post this one yourself</span>
      </header>

      <label htmlFor="founder-story" className="mt-4 block text-xs text-neutral-400">
        Your story: how Hexxo is going and what you're building
      </label>
      <textarea
        id="founder-story"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={9}
        placeholder={supported ? "Hold ⌘D, or press the mic, and talk. Your words show up here." : undefined}
        className={`mt-1.5 w-full rounded-lg border bg-neutral-950 p-2.5 text-base leading-relaxed text-neutral-100 sm:text-sm ${listening ? "border-red-400" : "border-neutral-700"}`}
      />

      <div className="mt-2 flex flex-wrap items-center gap-2.5">
        {supported ? (
          <>
            <button
              type="button"
              onClick={listening ? stop : start}
              aria-label={listening ? "Stop talking" : "Start talking"}
              aria-pressed={listening}
              className={`grid size-11 place-items-center rounded-full ${listening ? "bg-red-400 text-neutral-950" : "bg-neutral-800 text-neutral-100 hover:bg-neutral-700"}`}
            >
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="9" y="2" width="6" height="12" rx="3" />
                <path d="M5 10a7 7 0 0 0 14 0" />
                <path d="M12 17v5" />
              </svg>
            </button>
            {listening ? (
              <span role="status" className="flex min-w-0 items-center gap-2 text-sm text-red-300">
                <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-red-400 motion-safe:animate-pulse" />
                {heard ? `“${heard}”` : "Listening… let go of ⌘D to stop"}
              </span>
            ) : (
              <span className="text-sm text-neutral-400">
                Hold <kbd className="rounded border border-neutral-700 bg-neutral-800 px-1.5 font-sans text-neutral-200">⌘</kbd>{" "}
                <kbd className="rounded border border-neutral-700 bg-neutral-800 px-1.5 font-sans text-neutral-200">D</kbd> to talk
              </span>
            )}
          </>
        ) : (
          <span className="text-sm text-neutral-400">Talking works in Chrome, Edge or Safari. Here you can type.</span>
        )}
        <span className={`ml-auto text-xs ${over ? "text-amber-300" : "text-neutral-400"}`}>
          {text.length.toLocaleString("en-US")} / {LIMIT.toLocaleString("en-US")}
          {over && " (LinkedIn won't take more)"}
        </span>
      </div>
      {micError && <p role="alert" className="mt-2 text-sm text-red-300">{micError}</p>}

      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void copy()}
          disabled={!text.trim()}
          className="min-h-11 rounded-lg bg-emerald-500 px-3 py-2 text-sm font-medium text-neutral-950 hover:bg-emerald-400 disabled:opacity-50"
        >
          Copy for LinkedIn
        </button>
        {copied && <span role="status" className="text-sm text-emerald-300">Copied. Paste it into a new post on your LinkedIn page.</span>}
        {error && <span role="alert" className="text-sm text-red-300">{error}</span>}
      </div>
    </article>
  );
}
