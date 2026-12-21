import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  createBooking,
  listMyBookings,
  listManagerBookings,
  respondToBookingRequest,
  updateEventStatus,
  listAdminBookings,
  moderateBookingByAdmin,
  getBookingById,
  cancelMyBooking,
} from "../controllers/bookingController.js";

const router = Router();

// Static routes must come before parameterized /:id routes
router.get("/mine", requireAuth, requireRole("customer"), listMyBookings);
router.get("/manager", requireAuth, requireRole("manager"), listManagerBookings);
router.get("/admin", requireAuth, requireRole("admin"), listAdminBookings);
router.patch(
  "/admin/:id/moderate",
  requireAuth,
  requireRole("admin"),
  moderateBookingByAdmin
);

router.post("/", requireAuth, requireRole("customer"), createBooking);
router.get(
  "/:id",
  requireAuth,
  requireRole("customer", "manager", "admin"),
  getBookingById
);
router.patch(
  "/:id/cancel",
  requireAuth,
  requireRole("customer"),
  cancelMyBooking
);
router.patch(
  "/:id/respond",
  requireAuth,
  requireRole("manager"),
  respondToBookingRequest
);
router.patch(
  "/:id/status",
  requireAuth,
  requireRole("manager"),
  updateEventStatus
);

export default router;
