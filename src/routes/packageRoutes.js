import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  createPackage,
  listManagerPackages,
  listAdminPackages,
  updatePackage,
  deletePackage,
} from "../controllers/packageController.js";

const router = Router();

// Static routes must come before parameterized /:id routes
router.get(
  "/manager/mine",
  requireAuth,
  requireRole("manager"),
  listManagerPackages
);
router.get("/admin", requireAuth, requireRole("admin"), listAdminPackages);

router.post("/", requireAuth, requireRole("manager"), createPackage);
router.patch(
  "/:id",
  requireAuth,
  requireRole("manager", "admin"),
  updatePackage
);
router.delete(
  "/:id",
  requireAuth,
  requireRole("manager", "admin"),
  deletePackage
);

export default router;
