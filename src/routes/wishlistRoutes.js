import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  getMyWishlist,
  toggleWishlistPackage,
} from "../controllers/wishlistController.js";

const router = Router();

router.use(requireAuth, requireRole("customer"));

router.get("/", getMyWishlist);
router.post("/toggle/:packageId", toggleWishlistPackage);

export default router;
