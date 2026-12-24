import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const MAX_REMOTE_IMAGE_BYTES = 100 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const FETCH_TIMEOUT_MS = 20_000;

type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
type LookupLike = typeof lookup;

function isPrivateIPv4(address: string): boolean {
  const [a, b] = address.split(".").map(Number);
  return (
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b !== undefined && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    a === 0
  );
}

function isPrivateIPv6(address: string): boolean {
  const normalized = address.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "::1" ||
    normalized === "::" ||
    normalized.startsWith("fc") ||
    normalized.startsWith("fd") ||
    normalized.startsWith("fe8") ||
    normalized.startsWith("fe9") ||
    normalized.startsWith("fea") ||
    normalized.startsWith("feb")
  );
}

async function assertPublicURL(rawURL: string, lookupImpl: LookupLike = lookup): Promise<URL> {
  let url: URL;
  try {
    url = new URL(rawURL);
  } catch {
    throw new Error("invalid image URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("image URL must use http or https");
  }
  if (url.username || url.password || !url.hostname) {
    throw new Error("image URL is not allowed");
  }

  const hostname = url.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (hostname === "localhost" || hostname.endsWith(".localhost") || hostname.endsWith(".internal")) {
    throw new Error("private image hosts are not allowed");
  }
  const literalIP = isIP(hostname);
  if (literalIP === 4 && isPrivateIPv4(hostname)) throw new Error("private image hosts are not allowed");
  if (literalIP === 6 && isPrivateIPv6(hostname)) throw new Error("private image hosts are not allowed");

  if (!literalIP) {
    let records: Array<{ address: string }>;
    try {
      records = await lookupImpl(hostname, { all: true, verbatim: true });
    } catch {
      throw new Error("image host could not be resolved");
    }
    if (records.length === 0 || records.some(({ address }) => isIP(address) === 4 ? isPrivateIPv4(address) : isPrivateIPv6(address))) {
      throw new Error("private image hosts are not allowed");
    }
  }
  return url;
}

function responseFilename(url: URL, contentType: string): string {
  let basename = "";
  try {
    basename = decodeURIComponent(url.pathname.split("/").pop() || "");
  } catch {
    // Keep the generated MIME-based name when a URL has malformed escaping.
  }
  basename = basename.replace(/[^a-zA-Z0-9._-]/g, "");
  if (basename && basename !== ".") return basename.slice(0, 180);
  const subtype = contentType.split("/", 2)[1]?.split(";", 1)[0] || "png";
  return `remote-image.${subtype.replace(/[^a-zA-Z0-9]/g, "") || "png"}`;
}

/** Fetch one public image while keeping the browser away from cross-origin CORS. */
export async function proxyRemoteImage(
  request: Request,
  options: { fetchImpl?: FetchLike; lookupImpl?: LookupLike } = {},
): Promise<Response> {
  if (request.method !== "POST") return Response.json({ error: "method not allowed" }, { status: 405 });

  let payload: unknown;
  try {
    payload = await request.json();
  } catch {
    return Response.json({ error: "invalid JSON body" }, { status: 400 });
  }
  const rawURL = payload && typeof payload === "object" && "url" in payload
    ? (payload as { url?: unknown }).url
    : undefined;
  if (typeof rawURL !== "string" || rawURL.length > 4096) {
    return Response.json({ error: "a valid image URL is required" }, { status: 400 });
  }

  const fetchImpl = options.fetchImpl ?? fetch;
  const lookupImpl = options.lookupImpl ?? lookup;
  let current: URL;
  try {
    current = await assertPublicURL(rawURL, lookupImpl);
    for (let redirect = 0; redirect <= MAX_REDIRECTS; redirect++) {
      const response = await fetchImpl(current, {
        headers: { accept: "image/avif,image/webp,image/apng,image/svg+xml,image/*;q=0.8" },
        redirect: "manual",
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location");
        if (!location || redirect === MAX_REDIRECTS) {
          return Response.json({ error: "too many image redirects" }, { status: 502 });
        }
        current = await assertPublicURL(new URL(location, current).toString(), lookupImpl);
        continue;
      }
      if (!response.ok) return Response.json({ error: `image source returned ${response.status}` }, { status: 502 });

      const contentType = ((response.headers.get("content-type") || "").split(";", 1)[0] ?? "").trim().toLowerCase();
      if (!contentType.startsWith("image/")) {
        return Response.json({ error: "the URL did not return an image" }, { status: 415 });
      }
      const length = Number(response.headers.get("content-length"));
      if (Number.isFinite(length) && length > MAX_REMOTE_IMAGE_BYTES) {
        return Response.json({ error: "image exceeds the 100 MiB upload limit" }, { status: 413 });
      }
      const bytes = new Uint8Array(await response.arrayBuffer());
      if (bytes.byteLength === 0 || bytes.byteLength > MAX_REMOTE_IMAGE_BYTES) {
        return Response.json({ error: "image exceeds the 100 MiB upload limit" }, { status: 413 });
      }
      return new Response(bytes, {
        status: 200,
        headers: {
          "content-type": contentType,
          "content-length": String(bytes.byteLength),
          "content-disposition": `inline; filename="${responseFilename(current, contentType)}"`,
          "cache-control": "no-store",
        },
      });
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "image fetch failed";
    return Response.json({ error: message }, { status: 400 });
  }
  return Response.json({ error: "image fetch failed" }, { status: 502 });
}

export { assertPublicURL, MAX_REMOTE_IMAGE_BYTES };
