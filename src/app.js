import express from "express";
import cors from "cors";
import { env } from "./config/env.js";
import { isDBConnected } from "./config/db.js";

const app = express();

app.use(
  cors({
    origin: env.clientUrl,
    credentials: true,
  })
);

app.use(express.json());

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
