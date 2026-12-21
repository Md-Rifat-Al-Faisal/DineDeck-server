import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  createBooking,
  listMyBookings,
  getBookingById,
  cancelMyBooking,
} from "../controllers/bookingController.js";

const router = Router();

// Static routes must come before parameterized /:id routes
router.get("/mine", requireAuth, requireRole("customer"), listMyBookings);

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

export default router;
