import express from "express";
import cors from "cors";
import { toNodeHandler } from "better-auth/node";
import { env } from "./config/env.js";
import { isDBConnected } from "./config/db.js";
import { getAuth } from "./config/auth.js";
import { requireAuth } from "./middlewares/authMiddleware.js";
import { requireRole } from "./middlewares/roleMiddleware.js";
import userRoutes from "./routes/userRoutes.js";
import categoryRoutes from "./routes/categoryRoutes.js";
import packageRoutes from "./routes/packageRoutes.js";
import bookingRoutes from "./routes/bookingRoutes.js";
import paymentRoutes from "./routes/paymentRoutes.js";
import analyticsRoutes from "./routes/analyticsRoutes.js";
import reviewRoutes from "./routes/reviewRoutes.js";
import aiRoutes from "./routes/aiRoutes.js";
import notificationRoutes from "./routes/notificationRoutes.js";
import inquiryRoutes from "./routes/inquiryRoutes.js";
import wishlistRoutes from "./routes/wishlistRoutes.js";

const app = express();
app.set("trust proxy", 1);

const allowedOrigins = env.trustedOrigins;

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);

// BetterAuth must be mounted before express.json() consumes the request stream
app.all("/api/auth/{*any}", (req, res, next) =>
  toNodeHandler(getAuth())(req, res, next)
);

app.use(express.json());
app.use(express.urlencoded({ extended: true }));

app.get("/", (req, res) => {
  res.json({
    success: true,
    message: "Welcome to DineDeck API",
  });
});

app.get("/api/health", (req, res) => {
  res.status(200).json({
    success: true,
    service: "DineDeck API",
    status: "ok",
    database: isDBConnected() ? "connected" : "disconnected",
    environment: env.nodeEnv,
    timestamp: new Date().toISOString(),
  });
});

app.get("/api/me", requireAuth, (req, res) => {
  res.status(200).json({
    success: true,
    data: req.user,
  });
});

app.get("/api/admin/health", requireAuth, requireRole("admin"), (req, res) => {
  res.status(200).json({
    success: true,
    message: "Admin access verified",
    data: {
      id: req.user.id,
      email: req.user.email,
      role: req.user.role,
    },
  });
});

app.use("/api/users", userRoutes);
app.use("/api/categories", categoryRoutes);
app.use("/api/packages", packageRoutes);
app.use("/api/bookings", bookingRoutes);
app.use("/api/payments", paymentRoutes);
app.use("/api/analytics", analyticsRoutes);
app.use("/api/reviews", reviewRoutes);
app.use("/api/ai", aiRoutes);
app.use("/api/notifications", notificationRoutes);
app.use("/api/inquiries", inquiryRoutes);
app.use("/api/wishlist", wishlistRoutes);

// 404 fallback for unmatched routes
app.use((req, res) => {
  res.status(404).json({
    success: false,
    message: "Route not found",
  });
});

// Global error-handling middleware
app.use((err, req, res, next) => {
  console.error(err);

  const statusCode = err.statusCode || err.status || 500;
  const message =
    env.nodeEnv === "production" && statusCode === 500
      ? "Internal server error"
      : err.message || "Internal server error";

  res.status(statusCode).json({
    success: false,
    message,
  });
});

export default app;
