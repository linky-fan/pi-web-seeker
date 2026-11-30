import { NextRequest, NextResponse } from "next/server";
import { localRequestRejection } from "./lib/request-guard";

const ACCESS_COOKIE = "pi_web_access_token";

function getAccessToken(): string | null {
  const token = process.env.PI_WEB_ACCESS_TOKEN?.trim();
  return token || null;
}

function getBearerToken(header: string | null): string | null {
  if (!header) return null;
  const prefix = "Bearer ";
  return header.startsWith(prefix) ? header.slice(prefix.length).trim() : null;
}

function hasValidToken(req: NextRequest, expected: string): boolean {
  const headerToken = getBearerToken(req.headers.get("authorization"));
  const explicitHeaderToken = req.headers.get("x-pi-web-token")?.trim() || null;
  const cookieToken = req.cookies.get(ACCESS_COOKIE)?.value?.trim() || null;
  return headerToken === expected || explicitHeaderToken === expected || cookieToken === expected;
}

export function proxy(req: NextRequest) {
  const expected = getAccessToken();
  const rejected = localRequestRejection({
    method: req.method,
    url: req.url,
    host: req.headers.get("host"),
    origin: req.headers.get("origin"),
    secFetchSite: req.headers.get("sec-fetch-site"),
    accessTokenConfigured: Boolean(expected),
  });
  if (rejected) {
    return NextResponse.json({ error: "Untrusted local request" }, { status: 403 });
  }
  if (!expected) return NextResponse.next();

  if (req.nextUrl.pathname === "/login" || req.nextUrl.pathname === "/api/access-login") return NextResponse.next();

  if (!req.nextUrl.pathname.startsWith("/api/")) {
    if (hasValidToken(req, expected)) {
      return NextResponse.next();
    }
    const loginUrl = req.nextUrl.clone();
    const host = req.headers.get("host");
    if (host) loginUrl.host = host;
    loginUrl.pathname = "/login";
    loginUrl.search = "";
    return NextResponse.redirect(loginUrl);
  }

  if (hasValidToken(req, expected)) {
    return NextResponse.next();
  }

  return NextResponse.json(
    { error: "Unauthorized" },
    { status: 401, headers: { "WWW-Authenticate": "Bearer" } }
  );
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
