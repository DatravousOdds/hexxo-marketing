import express, { type ErrorRequestHandler } from "express";
import { APP_NAME } from "@hexxo/shared";
import { MemoryQueueStore } from "./store/memoryStore.js";
import { SupabaseQueueStore } from "./store/supabaseStore.js";
import type { QueueStore } from "./store/queueStore.js";
import { queueRouter } from "./routes/queue.js";
import { seed } from "./seed.js";
import { startScheduler } from "./publish/scheduler.js";
import { LIVE, send } from "./publish/senders.js";

const app = express();
const PORT = Number(process.env.PORT ?? 4000);

// With both keys, posts live in Supabase. With neither, they live in memory
// with sample drafts and reset on restart. One key alone is a setup mistake.
const { SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY } = process.env;
if (!SUPABASE_URL !== !SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error("Set both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in apps/server/.env, or neither");
}
let store: QueueStore;
if (SUPABASE_URL && SUPABASE_SERVICE_ROLE_KEY) {
  store = new SupabaseQueueStore(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);
  console.log("Queue: saved in Supabase");
} else {
  const memory = new MemoryQueueStore();
  await seed(memory);
  store = memory;
  console.log("Queue: in memory with sample posts (resets on restart)");
}
startScheduler(store, send);
console.log(LIVE ? "Real posting is ON" : "Real posting is off: posts are only pretended");

app.use(express.json({ limit: "100kb" }));

// Liveness check: lets the host (and you) confirm the server is up.
app.get("/health", (_req, res) => {
  res.json({ ok: true, app: APP_NAME });
});

app.use("/queue", queueRouter(store));

// Last stop for unexpected errors: log the detail, return nothing internal.
const onError: ErrorRequestHandler = (err, _req, res, _next) => {
  console.error(err);
  res.status(500).json({ error: "Something went wrong" });
};
app.use(onError);

app.listen(PORT, () => {
  console.log(`${APP_NAME} server on http://localhost:${PORT}`);
});
