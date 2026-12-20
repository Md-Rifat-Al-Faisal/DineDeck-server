import { createRemoteJWKSet, jwtVerify } from "jose";
import { env } from "../config/env.js";

let jwks = null;

function getJwks() {
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL("/api/auth/jwks", env.betterAuthUrl));
  }
  return jwks;
}

export async function verifyBetterAuthJwt(token) {
  const { payload } = await jwtVerify(token, getJwks(), {
    issuer: env.betterAuthUrl,
    audience: env.betterAuthUrl,
  });

  return payload;
}
