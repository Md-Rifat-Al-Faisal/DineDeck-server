import { createLocalJWKSet, jwtVerify } from "jose";
import { env } from "../config/env.js";
import { getAuth } from "../config/auth.js";

const JWKS_CACHE_TTL_MS = 5 * 60 * 1000;

let cachedJwksResolver = null;
let cachedAt = 0;

async function loadLocalJwks(forceRefresh = false) {
  const now = Date.now();
  if (!forceRefresh && cachedJwksResolver && now - cachedAt < JWKS_CACHE_TTL_MS) {
    return cachedJwksResolver;
  }

  const jwksPayload = await getAuth().api.getJwks();
  if (!jwksPayload || !Array.isArray(jwksPayload.keys) || !jwksPayload.keys.length) {
    throw new Error("Unable to load active JWKS signing keys");
  }

  cachedJwksResolver = createLocalJWKSet(jwksPayload);
  cachedAt = now;
  return cachedJwksResolver;
}

export async function verifyBetterAuthJwt(token) {
  const validAuthorities = Array.from(
    new Set([env.betterAuthUrl, env.clientUrl, env.serverUrl].filter(Boolean))
  );

  try {
    const jwks = await loadLocalJwks(false);
    const { payload } = await jwtVerify(token, jwks, {
      issuer: validAuthorities,
      audience: validAuthorities,
    });
    return payload;
  } catch (error) {
    if (error?.code === "ERR_JWKS_NO_MATCHING_KEY") {
      const refreshedJwks = await loadLocalJwks(true);
      const { payload } = await jwtVerify(token, refreshedJwks, {
        issuer: validAuthorities,
        audience: validAuthorities,
      });
      return payload;
    }
    throw error;
  }
}
