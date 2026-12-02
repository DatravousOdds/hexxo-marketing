import { z } from "zod";

/** One writer as the dashboard shows it: on or off, and what it does or what's missing. */
export const WriterStatusSchema = z.object({ name: z.string(), on: z.boolean(), detail: z.string() });
export type WriterStatus = z.infer<typeof WriterStatusSchema>;
