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
import { supabasePhotos } from "./agents/newsletterPhotos.js";
import { startRedrafts } from "./agents/redraft.js";
import { storeSourceFromEnv } from "./agents/storeListings.js";
import { resendNotifier } from "./notify.js";
import { SupabaseConnectionStore, type ConnectionStore } from "./connections.js";
import { currentThreadsLine, RENEW_CHECK_MS, threadsLogin } from "./threadsLogin.js";
import { currentLinkedInLine, linkedinLogin } from "./linkedinLogin.js";
import { LIVE, realSender, sendFake } from "./publish/senders.js";
import { linkedinSender } from "./publish/linkedin.js";
import { threadsSender } from "./publish/threads.js";
import { supabasePictures, type SavePicture } from "./publish/postPictures.js";
import { siteSender } from "./publish/site.js";
import { liveGuides } from "./routes/guides.js";
import { resendSender } from "./publish/email.js";
import { serviceAccountFromEnv, startSubscriberSync } from "./subscribers.js";
import { SEGMENT } from "./agents/newsletter.js";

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
// Render sets RENDER_EXTERNAL_URL to the live address; on your machine the dashboard is on Vite's port.
const dashboardUrl = process.env.RENDER_EXTERNAL_URL ?? "http://localhost:5173";
const online = process.env.NODE_ENV === "production";
// Where Threads sends you back after Allow. Your Meta app must list this exact address.
const threadsRedirect = `${dashboardUrl}/api/threads/callback`;
// Where LinkedIn sends you back after Allow. Your LinkedIn app's Auth tab must list this exact address.
const linkedinRedirect = `${dashboardUrl}/api/linkedin/callback`;
let store: QueueStore;
let connections: ConnectionStore | null = null;
let savePicture: SavePicture | null = null;
let threads: ReturnType<typeof threadsLogin> | null = null;
const organizationId = process.env.LINKEDIN_ORGANIZATION_ID;
let linkedin: ReturnType<typeof linkedinLogin> | null = null;
let email: ReturnType<typeof resendNotifier> | null = null;
// Read before anything starts, so a broken key stops the server whichever mode it's in.
const storeKey = serviceAccountFromEnv();
let newsletterList: ReturnType<typeof startSubscriberSync> | null = null;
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
  connections = new SupabaseConnectionStore(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  savePicture = supabasePictures(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  const { THREADS_APP_ID, THREADS_APP_SECRET } = process.env;
  if (THREADS_APP_ID && THREADS_APP_SECRET) {
    threads = threadsLogin({ appId: THREADS_APP_ID, appSecret: THREADS_APP_SECRET, redirectUri: threadsRedirect }, connections);
    // Now and daily: a server that restarts often (every merge) still gets its check in.
    void threads.renew();
    setInterval(threads.renew, RENEW_CHECK_MS);
  }
  const { LINKEDIN_CLIENT_ID, LINKEDIN_CLIENT_SECRET } = process.env;
  if (LINKEDIN_CLIENT_ID && LINKEDIN_CLIENT_SECRET) {
    linkedin = linkedinLogin({ organizationId, clientId: LINKEDIN_CLIENT_ID, clientSecret: LINKEDIN_CLIENT_SECRET, redirectUri: linkedinRedirect }, connections);
  }
  const { RESEND_API_KEY } = process.env;
  if (RESEND_API_KEY) email = resendNotifier(RESEND_API_KEY, OWNER_EMAIL, dashboardUrl, APP_NAME);
  // Keeps the Resend newsletter list matching who opted in on the store.
  if (storeKey && RESEND_API_KEY) newsletterList = startSubscriberSync(storeKey, RESEND_API_KEY, SEGMENT);
  // Supabase only: in memory mode the drafts would vanish on restart but still cost money.
  if (process.env.ANTHROPIC_API_KEY) {
    const smallPhoto = supabasePhotos(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
    lastProblems = startWeeklyWriter(store, storeSourceFromEnv(BUSINESS.website), email?.notify ?? null, smallPhoto);
  }
} else {
  const memory = new MemoryQueueStore();
  await seed(memory);
  store = memory;
  console.log("Queue: in memory with sample posts (resets on restart). Login: off");
}
// Edit: the writer redoes a post from your note. Sample posts come back unchanged, so trying it out costs nothing.
startRedrafts(store, Boolean(SUPABASE_URL && process.env.ANTHROPIC_API_KEY));
// Which writers are on, in the log and on the dashboard, so a missing setting is easy to spot.
const writers = writerStatus({
  supabase: Boolean(SUPABASE_URL), claudeKey: Boolean(process.env.ANTHROPIC_API_KEY),
  storeSettings: storeSourceFromEnv(BUSINESS.website) !== null, postalAddress: Boolean(process.env.EMAIL_POSTAL_ADDRESS?.trim()), resendKey: Boolean(process.env.RESEND_API_KEY), storeKey: storeKey !== null, online,
});
for (const w of writers) console.log(`${w.name}: ${w.on ? "on" : "off"}. ${w.detail}`);
// Real posting only with PUBLISH_LIVE=true, and only to networks with a real sender (LinkedIn and Threads once connected, guides, and newsletters).
// Every other real post comes to you. Only the sample posts are pretended: a real one must never say "posted" when it wasn't.
// Newsletters go out through Resend with both settings. EMAIL_FROM must be on a domain you verified in Resend.
const { RESEND_API_KEY, EMAIL_FROM } = process.env;
const emailSender = RESEND_API_KEY && EMAIL_FROM ? { email: resendSender(RESEND_API_KEY, EMAIL_FROM) } : {};
const channels = connections && savePicture && LIVE ? {
  ...(linkedin && { linkedin: linkedinSender(connections, organizationId) }),
  threads: threadsSender(connections, savePicture),
  site: siteSender(BUSINESS.website),
  ...emailSender,
} : {};
startScheduler(store, connections ? realSender(channels) : sendFake, email?.notify ?? null);
console.log(!connections ? "Sample posts are only pretended" : LIVE ? "Real posting is ON" : "Real posting is off: approved posts come to you");
if (connections && LIVE) console.log(emailSender.email ? "Newsletters: sent through Resend" : "Newsletters: come to you. Set RESEND_API_KEY and EMAIL_FROM to send them through Resend");

app.use(express.json({ limit: "100kb" }));

// Liveness check: lets the host (and you) confirm the server is up.
app.get("/health", (_req, res) => {
  res.json({ ok: true, app: APP_NAME });
});

// The same /api path the dashboard calls, whether through Vite's dev proxy or in production.
app.use("/api/queue", ...login, queueRouter(store));
// Public, no sign-in: your store reads this to show guides. Only guides that are live, so nothing
// you haven't approved, and only what the guide page itself shows.
app.get("/api/guides", async (_req, res) => {
  res.set("Cache-Control", "public, max-age=300").json(await liveGuides(store));
});
// Owner only: which settings are missing is nobody else's business.
app.get("/api/status", ...login, async (_req, res) => {
  const threadsSetup = { supabase: connections !== null, appSettings: threads !== null, live: LIVE, online, redirectUri: threadsRedirect, timeZone: BUSINESS.timezone };
  const linkedinSetup = { organizationId, supabase: connections !== null, appSettings: linkedin !== null, live: LIVE, online, redirectUri: linkedinRedirect, timeZone: BUSINESS.timezone };
  res.json([
    ...writers.map((w) => ({
      ...w,
      problem: (w.name === "Email pings" ? email?.problem() : w.name === "Newsletter list" ? newsletterList?.problem() : lastProblems().get(w.name)) ?? null,
    })),
    ...await Promise.all([
      currentThreadsLine(threadsSetup, connections, threads?.problem() ?? null, new Date()),
      currentLinkedInLine(linkedinSetup, connections, linkedin?.problem() ?? null, new Date()),
    ]),
  ]);
});

// Connecting Threads. Starting needs your sign-in. Threads' redirect back can't carry it,
// so the one-time state from start() proves the reply belongs to a Connect you clicked.
app.post("/api/threads/connect", ...login, (_req, res) => {
  if (threads) res.json({ url: threads.start() });
  else res.status(404).json({ error: "Threads isn't set up on the server yet" });
});
app.get("/api/threads/callback", async (req, res) => {
  // A failure is logged and shown on the dashboard's Threads line; you land back on the dashboard either way.
  await threads?.finish(req.query).catch((e: Error) => console.error(e.message));
  res.redirect(303, "/");
});
// Connecting LinkedIn works the same way.
app.post("/api/linkedin/connect", ...login, (_req, res) => {
  if (linkedin) res.json({ url: linkedin.start() });
  else res.status(404).json({ error: "LinkedIn isn't set up on the server yet" });
});
app.get("/api/linkedin/callback", async (req, res) => {
  await linkedin?.finish(req.query).catch((e: Error) => console.error(e.message));
  res.redirect(303, "/");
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
