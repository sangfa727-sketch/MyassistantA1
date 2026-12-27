import { createNeonAuth } from "@neon/auth/next/server";

const baseUrl = process.env.NEON_AUTH_BASE_URL;
const cookieSecret = process.env.NEON_AUTH_COOKIE_SECRET;
if (!baseUrl || !/^https:\/\//i.test(baseUrl)) throw new Error("NEON_AUTH_BASE_URL must be a valid HTTPS URL.");
if (!cookieSecret || Buffer.byteLength(cookieSecret, "utf8") < 32) throw new Error("NEON_AUTH_COOKIE_SECRET must contain at least 32 bytes.");

export const auth = createNeonAuth({ baseUrl, cookies: { secret: cookieSecret } });
