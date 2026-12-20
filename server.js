import app from "./src/app.js";
import { env } from "./src/config/env.js";
import { connectDB, closeDB } from "./src/config/db.js";
import { initAuth } from "./src/config/auth.js";

let server = null;
let isShuttingDown = false;

async function shutdown(signal) {
  if (isShuttingDown) return;
  isShuttingDown = true;

  console.log(`\nReceived ${signal}. Shutting down DineDeck server...`);

  if (server) {
    await new Promise((resolve) => server.close(resolve));
  }

  await closeDB();
  process.exit(0);
}

process.on("SIGINT", () => shutdown("SIGINT"));
process.on("SIGTERM", () => shutdown("SIGTERM"));

async function startServer() {
  try {
    await connectDB();
    initAuth();

    server = app.listen(env.port, () => {
      console.log(`DineDeck server running on http://localhost:${env.port}`);
    });
  } catch (error) {
    console.error("Failed to start DineDeck server:", error.message || error);
    process.exit(1);
  }
}

startServer();
