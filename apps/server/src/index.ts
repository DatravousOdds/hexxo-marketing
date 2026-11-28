import express, { type ErrorRequestHandler } from "express";
import { APP_NAME } from "@hexxo/shared";
import { MemoryQueueStore } from "./store/memoryStore.js";
import { queueRouter } from "./routes/queue.js";
import { seed } from "./seed.js";
import { startScheduler } from "./publish/scheduler.js";
import { LIVE, send } from "./publish/senders.js";

const app = express();
const PORT = Number(process.env.PORT ?? 4000);

// In-memory for now; becomes a Supabase-backed store later, same interface.
const store = new MemoryQueueStore();
await seed(store);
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
