import { Router } from "express";
import { requireAuth } from "../middlewares/authMiddleware.js";
import { requireRole } from "../middlewares/roleMiddleware.js";
import {
  initiatePayment,
  handleSslSuccess,
  handleSslIpn,
  handleSslFail,
  handleSslCancel,
  listMyPayments,
  listManagerPayments,
  listAdminPayments,
  refundPaymentByAdmin,
  getPaymentByTransactionId,
} from "../controllers/paymentController.js";

const router = Router();

// Static routes must come before parameterized routes
router.post(
  "/initiate",
  requireAuth,
  requireRole("customer"),
  initiatePayment
);

// Public SSLCommerz gateway webhook & redirect callbacks
router.post("/sslcommerz/success", handleSslSuccess);
router.post("/sslcommerz/ipn", handleSslIpn);
router.post("/sslcommerz/fail", handleSslFail);
router.post("/sslcommerz/cancel", handleSslCancel);

// Role-protected payment dashboard listings
router.get("/mine", requireAuth, requireRole("customer"), listMyPayments);
router.get(
  "/manager",
  requireAuth,
  requireRole("manager"),
  listManagerPayments
);
router.get("/admin", requireAuth, requireRole("admin"), listAdminPayments);

// Parameterized routes
router.patch(
  "/admin/:id/refund",
  requireAuth,
  requireRole("admin"),
  refundPaymentByAdmin
);
router.get(
  "/transaction/:tranId",
  requireAuth,
  getPaymentByTransactionId
);

export default router;
