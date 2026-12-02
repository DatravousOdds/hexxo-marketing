import { z } from "zod";

/** One writer as the dashboard shows it: on or off, what it does or what's missing, and its last failure if any. */
export const WriterStatusSchema = z.object({
  name: z.string(), on: z.boolean(), detail: z.string(),
  problem: z.object({ at: z.iso.datetime(), message: z.string() }).nullable().default(null),
  connectPath: z.string().nullable().default(null), // where the dashboard starts connecting an account, for a network that needs it
});
export type WriterStatus = z.infer<typeof WriterStatusSchema>;
/** A line as the server builds it: the fields with defaults can be left out. */
export type WriterLine = z.input<typeof WriterStatusSchema>;
