import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  getMyProfile,
  updateMyProfile,
  listCustomers,
  listManagers,
  createManager,
  getUserById,
  updateUserRole,
  updateUserStatus,
} from "../controllers/userController.js";

const router = Router();

// Static routes must come before parameterized /:id routes
router.get("/me", requireAuth, getMyProfile);
router.patch("/me", requireAuth, updateMyProfile);

router.get("/customers", requireAuth, requireRole("admin"), listCustomers);
router.get("/managers", requireAuth, requireRole("admin"), listManagers);
router.post("/managers", requireAuth, requireRole("admin"), createManager);

router.get("/:id", requireAuth, requireRole("admin"), getUserById);
router.patch("/:id/role", requireAuth, requireRole("admin"), updateUserRole);
router.patch("/:id/status", requireAuth, requireRole("admin"), updateUserStatus);

export default router;
