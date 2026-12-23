import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  createReview,
  listFeaturedReviews,
  listPackageReviews,
  listMyReviews,
  listManagerReviews,
  deleteReviewByAdmin,
} from "../controllers/reviewController.js";

const router = Router();

router.get("/featured", listFeaturedReviews);
router.get("/mine", requireAuth, requireRole("customer"), listMyReviews);
router.get("/manager", requireAuth, requireRole("manager"), listManagerReviews);
router.get("/package/:packageId", listPackageReviews);
router.post("/", requireAuth, requireRole("customer"), createReview);
router.delete("/:id", requireAuth, requireRole("admin"), deleteReviewByAdmin);

export default router;
