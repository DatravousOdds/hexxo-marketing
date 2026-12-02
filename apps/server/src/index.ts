import { fileURLToPath } from "node:url";
import express, { type ErrorRequestHandler, type RequestHandler } from "express";
import { requireOwner, supabaseEmailForToken } from "./auth.js";
import { APP_NAME, BUSINESS } from "@hexxo/shared";
import { MemoryQueueStore } from "./store/memoryStore.js";
import { SupabaseQueueStore } from "./store/supabaseStore.js";
import type { QueueStore } from "./store/queueStore.js";
import { queueRouter } from "./routes/queue.js";
import { seed } from "./seed.js";
import { startScheduler } from "./publish/scheduler.js";
import { startWeeklyWriter, writerStatus } from "./agents/weeklyWriter.js";
import { storeSourceFromEnv } from "./agents/storeListings.js";
import { resendNotifier } from "./notify.js";
import { LIVE, send } from "./publish/senders.js";

const app = express();
const PORT = Number(process.env.PORT ?? 4000);

// With both keys, posts live in Supabase. With neither, they live in memory
// with sample drafts and reset on restart. One key alone is a setup mistake.
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL !== !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in apps/server/.env, or neither");
}
// Online (Render sets NODE_ENV=production), sample mode would put a dashboard with no login on the internet.
if (process.env.NODE_ENV === "production" && !SUPABASE_URL) {
  throw new Error("Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in Render > Environment. Online, the server won't run on sample data with login off.");
}
let store: QueueStore;
// Each writer's latest failure, for the dashboard. Empty when the writers aren't running.
let lastProblems: () => ReadonlyMap<string, { at: string; message: string }> = () => new Map();
// With Supabase, only the owner's sign-in may use the queue. In memory mode it's
// sample data on your own machine, and there's no Supabase to sign in with.
const login: RequestHandler[] = [];
if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
  const { OWNER_EMAIL } = process.env;
  if (!OWNER_EMAIL) throw new Error("Set OWNER_EMAIL in apps/server/.env: only that account can use the dashboard");
  store = new SupabaseQueueStore(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  login.push(requireOwner(OWNER_EMAIL, supabaseEmailForToken(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)));
  console.log("Queue: saved in Supabase. Login: owner only");
  // Supabase only: in memory mode the drafts would vanish on restart but still cost money.
  if (process.env.ANTHROPIC_API_KEY) {
    // Render sets RENDER_EXTERNAL_URL to the live address; on your machine the dashboard is on Vite's port.
    const dashboardUrl = process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173";
    const { RESEND_API_KEY } = process.env;
    const notify = RESEND_API_KEY ? resendNotifier(RESEND_API_KEY, OWNER_EMAIL, dashboardUrl, APP_NAME) : null;
    lastProblems = startWeeklyWriter(store, storeSourceFromEnv(BUSINESS.website), notify);
  }
} else {
  const memory = new MemoryQueueStore();
  await seed(memory);
  store = memory;
  console.log("Queue: in memory with sample posts (resets on restart). Login: off");
}
// Which writers are on, in the log and on the dashboard, so a missing setting is easy to spot.
const writers = writerStatus({
  supabase: Boolean(SUPABASE_URL), claudeKey: Boolean(process.env.ANTHROPIC_API_KEY),
  storeSettings: storeSourceFromEnv(BUSINESS.website) !== null, resendKey: Boolean(process.env.RESEND_API_KEY), online: process.env.NODE_ENV === "production",
});
for (const w of writers) console.log(`${w.name}: ${w.on ? "on" : "off"}. ${w.detail}`);
startScheduler(store, send);
console.log(LIVE ? "Real posting is ON" : "Real posting is off: posts are only pretended");

app.use(express.json({ limit: "100kb" }));

// Liveness check: lets the host (and you) confirm the server is up.
app.get("/health", (_req, res) => {
  res.json({ ok: true, app: APP_NAME });
});

// The same /api path the dashboard calls, whether through Vite's dev proxy or in production.
app.use("/api/queue", ...login, queueRouter(store));
// Owner only: which settings are missing is nobody else's business.
app.get("/api/status", ...login, (_req, res) => {
  res.json(writers.map((w) => ({ ...w, problem: lastProblems().get(w.name) ?? null })));
});

// The built dashboard (npm run build -w @hexxo/dashboard): the whole app lives at one
// address, so its /api calls need no CORS. In development, Vite serves it instead.
app.use(express.static(fileURLToPath(new URL("../../dashboard/dist", import.meta.url))));

// Last stop for unexpected errors: log the detail, return nothing internal.
const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
};
app.use(onError);

// Express 5 passes listen errors here (such as the port already in use): stop
// loudly, rather than print "server on" while another process answers.
app.listen(PORT, (err) => {
  if (err) throw err;
  console.log(`${APP_NAME} server on http://localhost:${PORT}`);
});
