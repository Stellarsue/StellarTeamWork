import { NextResponse, type NextRequest } from "next/server";
import { LOCALE_COOKIE, type SupportedLocale } from "@multica/core/i18n";
import {
  isSupportedLocale,
  MULTICA_LOCALE_HEADER,
  resolveLocaleFromSignals,
} from "./lib/locale-routing";
import {
  isLandingPath,
  landingPathLocale,
  localizeHref,
  splitLandingLocale,
  stripLandingLocale,
} from "./lib/landing-locale-path";
import { runtimeRewriteDestination } from "./config/runtime-urls";

// Old workspace-scoped route segments that existed before the URL refactor
// (pre-#1131). Any URL with these as the FIRST segment is a legacy URL that
// needs to be rewritten to /{slug}/{route}/... so old bookmarks, deep links,
// and post-revert-and-reapply users don't hit 404.
const LEGACY_ROUTE_SEGMENTS = new Set([
  "issues",
  "projects",
  "agents",
  "squads",
  "inbox",
  "my-issues",
  "autopilots",
  "runtimes",
  "skills",
  "settings",
  "usage",
]);

function resolveLocale(req: NextRequest): SupportedLocale {
  return resolveLocaleFromSignals({
    cookieLocale: req.cookies.get(LOCALE_COOKIE)?.value,
    acceptLanguage: req.headers.get("accept-language"),
  });
}

// Forward the resolved locale to RSC layouts via the `x-multica-locale`
// request header. layout.tsx reads it through `await headers()`. The
// `request: { headers }` form is what makes the header land on the upstream
// request — without it the value would only sit on the response.
function nextWithLocale(req: NextRequest, locale = resolveLocale(req)): NextResponse {
  const headers = new Headers(req.headers);
  headers.set(MULTICA_LOCALE_HEADER, locale);
  return NextResponse.next({ request: { headers } });
}

// Retain localized licensing, privacy and terms pages.
function routeLandingLocale(
  req: NextRequest,
  hasSession: boolean,
  lastSlug: string | undefined,
): NextResponse | null {
  const { pathname } = req.nextUrl;
  const prefixed = splitLandingLocale(pathname);
  if (prefixed) {
    // A workspace that took a language prefix as its slug before the prefix
    // was reserved keeps its bare root for its members.
    if (prefixed.path === "/" && hasSession && lastSlug === pathname.slice(1)) return null;
    const url = req.nextUrl.clone();
    url.pathname = prefixed.path;
    const headers = new Headers(req.headers);
    headers.set(MULTICA_LOCALE_HEADER, prefixed.locale);
    return NextResponse.rewrite(url, { request: { headers } });
  }
  if (!isLandingPath(pathname)) return null;

  // A remembered language choice goes to that language's URL. Without one the
  // root URL stays English — the same page crawlers index — and the page
  // offers the browser's language rather than switching to it.
  const cookie = req.cookies.get(LOCALE_COOKIE)?.value ?? null;
  const chosen = isSupportedLocale(cookie) ? landingPathLocale(cookie) : "en";
  if (chosen !== "en") {
    const url = req.nextUrl.clone();
    url.pathname = localizeHref(chosen, pathname);
    return NextResponse.redirect(url);
  }
  const resolved = resolveLocale(req);
  return nextWithLocale(req, landingPathLocale(resolved) === "en" ? resolved : "en");
}

export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const runtimeDestination = runtimeRewriteDestination(pathname, process.env);
  if (runtimeDestination) {
    const url = new URL(runtimeDestination);
    url.search = req.nextUrl.search;
    return NextResponse.rewrite(url);
  }

  const hasSession = req.cookies.has("multica_logged_in");
  const lastSlug = req.cookies.get("last_workspace_slug")?.value;

  // --- Legacy URL redirect: /issues/... → /{slug}/issues/... ---
  // Old bookmarks and clients that hit us before the slug migration would
  // otherwise 404 since the route moved under [workspaceSlug].
  const firstSegment = pathname.split("/")[1] ?? "";
  if (LEGACY_ROUTE_SEGMENTS.has(firstSegment)) {
    const url = req.nextUrl.clone();

    if (!hasSession) {
      url.pathname = "/login";
      return NextResponse.redirect(url);
    }

    if (lastSlug) {
      // Preserve deep-link path + query: /issues/abc → /{lastSlug}/issues/abc
      url.pathname = `/${lastSlug}${pathname}`;
      return NextResponse.redirect(url);
    }

    // Resolve the workspace list on the authenticated login page.
    url.pathname = "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  // Old site bookmarks should lead to the app without carrying campaign
  // parameters into a login, CLI authorization or workspace navigation.
  const path = stripLandingLocale(pathname);
  if (isLandingPath(path) && !["/licensing", "/privacy", "/terms"].includes(path)) {
    if (path === "/" && hasSession && lastSlug && pathname === "/" + lastSlug) {
      return nextWithLocale(req);
    }
    const url = req.nextUrl.clone();
    url.pathname = hasSession && lastSlug ? `/${lastSlug}/issues` : "/login";
    url.search = "";
    return NextResponse.redirect(url);
  }

  const landing = routeLandingLocale(req, hasSession, lastSlug);
  if (landing) return landing;

  // --- Default: forward locale header to RSC, no redirect/rewrite ---
  // Covers logged-out root path, /login, /:slug/*, and everything else.
  return nextWithLocale(req);
}

export const config = {
  // i18n header must land on every page request, so we use the standard
  // negative-lookahead pattern from Next's i18n guide, plus explicit runtime
  // proxy routes whose upstream origins are resolved from process.env at
  // request time instead of being baked into next.config.js at build time.
  matcher: [
    "/v1/:path*",
    // Uploads stream through an App Router handler instead of Proxy's body clone.
    "/api",
    "/api/((?!upload-file(?:/|$)|fetch-image(?:/|$)).*)",
    "/auth/:path*",
    "/docs/:path*",
    "/ws",
    "/collab",
    "/mcp",
    "/w/:slug/mcp",
    "/.well-known/oauth-protected-resource",
    "/.well-known/oauth-protected-resource/:path*",
    "/.well-known/oauth-authorization-server",
    "/.well-known/openid-configuration",
    "/oauth/register",
    "/oauth/token",
    "/oauth/revoke",
    "/((?!api|v1|_next/static|_next/image|favicon.ico|.*\\.).*)",
  ],
};
