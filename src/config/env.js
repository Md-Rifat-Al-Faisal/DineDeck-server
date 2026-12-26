import "dotenv/config";

function stripTrailingSlash(url) {
  return typeof url === "string" ? url.trim().replace(/\/+$/, "") : "";
}

const port = Number(process.env.PORT) || 5000;
const clientUrl = stripTrailingSlash(
  process.env.CLIENT_URL || "http://localhost:3000"
);
const serverUrl = stripTrailingSlash(
  process.env.SERVER_URL || `http://localhost:${port}`
);
const betterAuthUrl = stripTrailingSlash(
  process.env.BETTER_AUTH_URL || clientUrl || "http://localhost:3000"
);

const extraTrustedOrigins = (process.env.BETTER_AUTH_TRUSTED_ORIGINS || "")
  .split(",")
  .map((item) => stripTrailingSlash(item))
  .filter(Boolean);

const trustedOrigins = Array.from(
  new Set(
    [
      clientUrl,
      betterAuthUrl,
      serverUrl,
      ...(process.env.NODE_ENV !== "production"
        ? ["http://localhost:3000"]
        : []),
      ...extraTrustedOrigins,
    ].filter(Boolean)
  )
);

const rawSameSite = (
  process.env.BETTER_AUTH_COOKIE_SAMESITE || "lax"
).toLowerCase();
const cookieSameSite = ["lax", "strict", "none"].includes(rawSameSite)
  ? rawSameSite
  : "lax";

export const env = {
  port,
  nodeEnv: process.env.NODE_ENV || "development",
  clientUrl,
  serverUrl,
  betterAuthUrl,
  trustedOrigins,
  cookieSameSite,
  mongoUri: process.env.MONGODB_URI || "",
  dbName: process.env.DB_NAME || "dinedeck",
  betterAuthSecret: process.env.BETTER_AUTH_SECRET || "",
  googleClientId: process.env.GOOGLE_CLIENT_ID || "",
  googleClientSecret: process.env.GOOGLE_CLIENT_SECRET || "",
  adminName: process.env.ADMIN_NAME || "DineDeck Admin",
  adminEmail: process.env.ADMIN_EMAIL || "admin@dinedeck.com",
  adminPassword: process.env.ADMIN_PASSWORD || "",
  sslcommerzStoreId: process.env.SSLCOMMERZ_STORE_ID || "",
  sslcommerzStorePassword: process.env.SSLCOMMERZ_STORE_PASSWORD || "",
  sslcommerzIsLive: process.env.SSLCOMMERZ_IS_LIVE === "true",
  geminiApiKey: process.env.GEMINI_API_KEY || "",
  geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
  resendApiKey: process.env.RESEND_API_KEY || "",
  emailFrom: process.env.EMAIL_FROM || "DineDeck <onboarding@resend.dev>",
};
