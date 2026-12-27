import { useCallback, useEffect, useRef, useState } from "react";

// The browser's own speech-to-text. TypeScript's built-in types have its events but not the recognizer itself.
type Recognizer = {
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: SpeechRecognitionEvent) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEvent) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
};
type RecognizerClass = new () => Recognizer;

/** Chrome, Edge and Safari have it (Chrome and Edge under a webkit name); Firefox doesn't. */
function recognizerClass(): RecognizerClass | undefined {
  const w = globalThis as { SpeechRecognition?: RecognizerClass; webkitSpeechRecognition?: RecognizerClass };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const PROBLEMS: Partial<Record<SpeechRecognitionErrorCode, string>> = {
  "not-allowed": "The browser blocked the microphone. Allow it for this site from the address bar, then try again.",
  "service-not-allowed": "The browser blocked the microphone. Allow it for this site from the address bar, then try again.",
  "audio-capture": "No microphone found. Plug one in or check your sound settings.",
  network: "Couldn't reach the browser's speech service. Check your internet connection.",
  "no-speech": "Didn't hear anything. Try again a little closer to the mic.",
};

/**
 * Talk, and each finished phrase goes to onWords. `heard` is the phrase still being worked out.
 * onWords is captured when you start talking, so it must not depend on values from that render.
 * shortcut: the browser ends a session by itself after a long silence; you start talking again. Restart it if that bites.
 */
export function useDictation(onWords: (words: string) => void) {
  const [listening, setListening] = useState(false);
  const [heard, setHeard] = useState("");
  const [error, setError] = useState<string | null>(null);
  const live = useRef<Recognizer | null>(null);

  const start = useCallback(() => {
    const Make = recognizerClass();
    if (!Make || live.current) return; // already listening: holding a key repeats its press
    const r = new Make();
    r.continuous = true; // keep going through pauses until you stop
    r.interimResults = true; // show words as they come, so you know it hears you
    r.onresult = (e) => {
      let pending = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const result = e.results[i]!;
        const words = result[0]!.transcript.trim();
        if (result.isFinal) { if (words) onWords(words); } else pending += result[0]!.transcript;
      }
      setHeard(pending.trim());
    };
    r.onerror = (e) => { if (e.error !== "aborted") setError(PROBLEMS[e.error] ?? `Talking stopped (${e.error}).`); };
    r.onend = () => {
      live.current = null;
      setListening(false);
      setHeard("");
    };
    live.current = r;
    setError(null);
    setListening(true);
    r.start();
  }, [onWords]);

  // stop() rather than abort(), so the last phrase you said still arrives.
  const stop = useCallback(() => live.current?.stop(), []);

  // Leaving the tab mid-sentence turns the mic off.
  useEffect(() => () => live.current?.abort(), []);

  return { supported: recognizerClass() !== undefined, listening, heard, error, start, stop };
}
