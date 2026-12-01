import type { WriterStatus } from "@hexxo/shared";

/** Which writers are on. One that's off is in amber and says what's missing, so it stands out. */
export function Writers({ writers }: { writers: WriterStatus[] }) {
  return (
    <ul className="mt-4 space-y-1 text-sm" aria-label="What's running">
      {writers.map((w) => (
        <li key={w.name} className={w.on ? "text-neutral-400" : "text-amber-300"}>
          <span aria-hidden="true" className={w.on ? "text-emerald-400" : undefined}>{w.on ? "●" : "○"}</span>{" "}
          <span className="font-medium">{w.name}: {w.on ? "on" : "off"}.</span> {w.detail}
        </li>
      ))}
    </ul>
  );
}
