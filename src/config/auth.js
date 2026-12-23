import { betterAuth } from "better-auth";
import { mongodbAdapter } from "@better-auth/mongo-adapter";
import { jwt } from "better-auth/plugins";
import { env } from "./env.js";
import { getDB, getClient } from "./db.js";

let authInstance = null;

export function initAuth() {
  if (authInstance) {
    return authInstance;
  }

  if (!env.betterAuthSecret) {
    throw new Error("BETTER_AUTH_SECRET is missing. Update your .env file.");
  }

  const socialProviders =
    env.googleClientId && env.googleClientSecret
      ? {
          google: {
            clientId: env.googleClientId,
            clientSecret: env.googleClientSecret,
          },
        }
      : {};

  authInstance = betterAuth({
    appName: "DineDeck",
    secret: env.betterAuthSecret,
    baseURL: env.betterAuthUrl,
    trustedOrigins: env.trustedOrigins,
    advanced: {
      defaultCookieAttributes: {
        sameSite: env.cookieSameSite,
        secure:
          env.nodeEnv === "production" || env.cookieSameSite === "none",
        httpOnly: true,
      },
    },
    database: mongodbAdapter(getDB(), { client: getClient() }),
    emailAndPassword: {
      enabled: true,
      minPasswordLength: 8,
      maxPasswordLength: 128,
    },
    socialProviders,
    user: {
      additionalFields: {
        role: {
          type: "string",
          required: false,
          defaultValue: "customer",
          input: false,
        },
        phone: {
          type: "string",
          required: false,
          defaultValue: "",
        },
        address: {
          type: "string",
          required: false,
          defaultValue: "",
        },
        isActive: {
          type: "boolean",
          required: false,
          defaultValue: true,
          input: false,
        },
        businessName: {
          type: "string",
          required: false,
          defaultValue: "",
          input: false,
        },
        businessDescription: {
          type: "string",
          required: false,
          defaultValue: "",
          input: false,
        },
        businessImage: {
          type: "string",
          required: false,
          defaultValue: "",
          input: false,
        },
      },
    },
    plugins: [
      jwt({
        jwt: {
          issuer: env.betterAuthUrl,
          audience: env.betterAuthUrl,
        },
      }),
    ],
  });

  return authInstance;
}

export function getAuth() {
  if (!authInstance) {
    throw new Error("BetterAuth is not initialized. Call initAuth() first.");
  }
  return authInstance;
}
