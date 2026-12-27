import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { auth } from "./lib/auth/server";

const authProxy = auth.middleware({ loginUrl: "/auth/sign-in" });
export async function proxy(request: NextRequest) {
  const response = request.nextUrl.pathname === "/account" || request.nextUrl.pathname.startsWith("/account/") ? await authProxy(request) : NextResponse.next();
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Permissions-Policy", "camera=(), geolocation=(), payment=()");
  response.headers.set("X-DNS-Prefetch-Control", "off");
  if (request.nextUrl.pathname.startsWith("/api/")) response.headers.set("Cache-Control", "no-store");
  return response;
}
export const config = { matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"] };
