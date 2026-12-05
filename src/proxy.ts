import { type NextRequest, NextResponse } from "next/server";

const STATIONS = new Set(["/", "/grid", "/describe", "/vihren"]);

/**
 * Only the stations exist. The transmission's shell streams before the page
 * can call notFound(), which would leave the status at 200, so unknown paths
 * get a real 404 here instead.
 */
export function proxy(request: NextRequest) {
  const path = request.nextUrl.pathname.replace(/(.)\/$/, "$1");
  if (STATIONS.has(path)) {
    return NextResponse.next();
  }
  return NextResponse.rewrite(new URL("/_not-found", request.url), {
    status: 404,
  });
}

export const config = {
  // Pages only: skip Next internals, API routes, the dev lab and real files.
  matcher: [
    "/((?!_next/|api/|lab/|.*\\.(?:png|jpg|svg|ico|txt|xml|json|mp3|mp4|f32|u16)$).*)",
  ],
};
