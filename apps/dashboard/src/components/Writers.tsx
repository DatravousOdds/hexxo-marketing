import type { WriterStatus } from "@hexxo/shared";

const when = new Intl.DateTimeFormat(undefined, { weekday: "short", hour: "numeric", minute: "2-digit" });

/**
 * Which writers are on. One that's off, or whose last try failed, is in amber and says
 * what's wrong, so a wrong key shows here and not only in Render's logs.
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
          </li>
        );
      })}
    </ul>
  );
}
