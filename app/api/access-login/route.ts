import { NextRequest, NextResponse } from "next/server";

const MAX_BODY_BYTES = 4096;

export async function POST(req: NextRequest) {
  const expected = process.env.PI_WEB_ACCESS_TOKEN?.trim();
  if (!expected) return new NextResponse("Login is not configured", { status: 404 });

  const origin = req.headers.get("origin");
  const host = req.headers.get("host");
  let originUrl: URL;
  try {
    originUrl = new URL(origin ?? "");
    if (!host || originUrl.host.toLowerCase() !== host.toLowerCase() || !["http:", "https:"].includes(originUrl.protocol)) {
      return new NextResponse("Forbidden", { status: 403 });
    }
  } catch {
    return new NextResponse("Forbidden", { status: 403 });
  }
  if (req.headers.get("sec-fetch-site") === "cross-site") return new NextResponse("Forbidden", { status: 403 });
  if (!req.headers.get("content-type")?.toLowerCase().startsWith("application/x-www-form-urlencoded")) {
    return new NextResponse("Unsupported media type", { status: 415 });
  }
  const reader = req.body?.getReader();
  if (!reader) return new NextResponse("Bad request", { status: 400 });
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel();
      return new NextResponse("Request too large", { status: 413 });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  const token = new URLSearchParams(new TextDecoder().decode(bytes)).get("token")?.trim();
  if (!token || token !== expected) {
    return NextResponse.redirect(new URL("/login?error=1", originUrl), 303);
  }
  const res = NextResponse.redirect(new URL("/", originUrl), 303);
  res.cookies.set("pi_web_access_token", expected, {
    httpOnly: true, sameSite: "strict", secure: originUrl.protocol === "https:", path: "/",
  });
  res.headers.set("Cache-Control", "no-store");
  return res;
}
