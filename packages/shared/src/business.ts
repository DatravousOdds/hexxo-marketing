import { z } from "zod";
import raw from "../../../business.json" with { type: "json" };

/** Posting days, counted from the Sunday that names a week: Monday is 1, Sunday is 7. */
export const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"] as const;

const isTimeZone = (timeZone: string) => {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
    return true;
  } catch {
    return false;
  }
};

// Strict: an unknown field is refused, so a typo like "timeZone" fails loudly, and
// nothing private sneaks in. This file is bundled into the dashboard, which anyone can read.
export const BusinessSchema = z.strictObject({
  name: z.string().trim().min(1),
  website: z.url({ protocol: /^https?$/ }),
  timezone: z.string().refine(isTimeZone, "Not a timezone. Use a name like America/Chicago"),
  postTime: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use 24-hour time, like 12:00"),
  weeklyPosts: z.array(z.strictObject({
    day: z.enum(DAYS),
    channel: z.enum(["x", "threads", "instagram", "linkedin"]), // the ones the social writer knows so far
  })).min(1),
});
export type Business = z.infer<typeof BusinessSchema>;

const parsed = BusinessSchema.safeParse(raw);
if (!parsed.success) throw new Error(`business.json has a problem:\n${z.prettifyError(parsed.error)}`);

/** The business this team markets. Change it in business.json at the repo root; no code change needed. */
export const BUSINESS: Business = parsed.data;
