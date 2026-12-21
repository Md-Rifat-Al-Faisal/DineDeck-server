import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  getCustomerAnalytics,
  getManagerAnalytics,
  getAdminAnalytics,
} from "../controllers/analyticsController.js";

const router = Router();

router.get(
  "/customer",
  requireAuth,
  requireRole("customer"),
  getCustomerAnalytics
);
router.get(
  "/manager",
  requireAuth,
  requireRole("manager"),
  getManagerAnalytics
);
router.get("/admin", requireAuth, requireRole("admin"), getAdminAnalytics);

export default router;
