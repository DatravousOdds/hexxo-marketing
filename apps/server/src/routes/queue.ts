import { Router, type Request, type Response, type NextFunction } from "express";
import { z } from "zod";
import { StatusSchema } from "@hexxo/shared";
import { TransitionError, type QueueStore } from "../store/queueStore.js";
import { makePicture } from "../picture.js";

const ListQuery = z.object({
  weekOf: z.iso.date().optional(),
  status: StatusSchema.optional(),
});

const TransitionBody = z.object({
  to: StatusSchema,
  note: z.string().max(2000).optional(),
});

const HTTP_FOR: Record<TransitionError["code"], number> = {
  not_found: 404,
  not_allowed: 409, // conflict: the item's current status doesn't allow this move
  note_required: 400,
};

/**
 * Owner-facing queue API. Every move goes through store.transition, which
 * checks TRANSITIONS, so there's one place that decides what's allowed.
 * The actor is always "owner" here: agents and the scheduler won't use HTTP.
 */
export function queueRouter(store: QueueStore): Router {
  const router = Router();

  router.get("/", async (req: Request, res: Response, next: NextFunction) => {
    try {
      const query = ListQuery.safeParse(req.query);
      if (!query.success) return res.status(400).json({ error: z.prettifyError(query.error) });
      res.json(await store.list(query.data));
    } catch (e) { next(e); }
  });

  router.get("/:id", async (req, res, next) => {
    try {
      const item = await store.get(req.params.id);
      if (!item) return res.status(404).json({ error: "Item not found" });
      res.json({ item, audit: await store.audit(item.id) });
    } catch (e) { next(e); }
  });

  // Drawn from the post's words each time (about 25 ms) rather than stored, so it always matches what you approve.
  router.get("/:id/picture", async (req, res, next) => {
    try {
      const item = await store.get(req.params.id);
      if (item?.content.kind !== "post" || !item.content.picture) return res.status(404).json({ error: "This post has no picture" });
      res.type("jpeg").set("Cache-Control", "no-store").send(await makePicture(item.content.picture));
    } catch (e) { next(e); }
  });

  router.post("/:id/transition", async (req, res, next) => {
    try {
      const body = TransitionBody.safeParse(req.body);
      if (!body.success) return res.status(400).json({ error: z.prettifyError(body.error) });
      const item = await store.transition(req.params.id, body.data.to, "owner", { note: body.data.note });
      res.json(item);
    } catch (e) {
      if (e instanceof TransitionError) return res.status(HTTP_FOR[e.code]).json({ error: e.message });
      next(e);
    }
  });

  return router;
}
