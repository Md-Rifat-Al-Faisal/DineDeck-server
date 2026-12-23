import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import {
  listMyNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from "../controllers/notificationController.js";

const router = Router();

router.use(requireAuth);

router.get("/", listMyNotifications);
router.patch("/read-all", markAllNotificationsRead);
router.patch("/:id/read", markNotificationRead);

export default router;
