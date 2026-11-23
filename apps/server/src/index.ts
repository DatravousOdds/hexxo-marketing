import express from "express";
import { APP_NAME } from "@hexxo/shared";

const app = express();
const PORT = Number(process.env.PORT ?? 4000);

app.use(express.json());

// Liveness check: lets the host (and you) confirm the server is up.
app.get("/health", (_req, res) => {
  res.json({ ok: true, app: APP_NAME });
});

app.listen(PORT, () => {
  console.log(`${APP_NAME} server on http://localhost:${PORT}`);
});
