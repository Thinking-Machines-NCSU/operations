import { NextResponse, type NextRequest } from "next/server";
import { AUTHORIZATION_ID, BASE_PATH, CONNECT_COOKIE } from "@/lib/paths";
import { updateSession } from "@/lib/supabase/proxy";

/**
 * Keeps the session fresh and sends signed-out visitors to /login. This is an optimistic check only:
 * pages and actions still call requireOfficer(), which also checks the officer allowlist.
 */
export async function proxy(request: NextRequest) {
  const { response, signedIn } = await updateSession(request);
  const path = request.nextUrl.pathname;
  // Connecting an agent may need a sign-in first. This brings them back to it afterwards.
  const connecting = path === "/oauth/consent" ? request.nextUrl.searchParams.get("authorization_id") : null;
  const remember = (r: NextResponse) => {
    if (connecting && AUTHORIZATION_ID.test(connecting)) {
      r.cookies.set(CONNECT_COOKIE, connecting, { path: BASE_PATH, maxAge: 600, httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" });
    }
    return r;
  };
  const isPublic = path === "/login" || path.startsWith("/auth/");
  if (!signedIn && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    url.search = "";
    return remember(NextResponse.redirect(url));
  }
  return remember(response);
}

export const config = {
  // With a basePath, the pattern alone misses the app's own root (Home).
  matcher: ["/", "/((?!api/|_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp|ico)$).*)"],
};
