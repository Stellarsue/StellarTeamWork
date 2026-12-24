const MAX_REMOTE_IMAGE_BYTES = 100 * 1024 * 1024;

function filenameFromURL(rawURL: string, contentType: string): string {
  try {
    const url = new URL(rawURL);
    const value = decodeURIComponent(url.pathname.split("/").pop() || "").replace(/[^a-zA-Z0-9._-]/g, "");
    if (value && value !== ".") return value.slice(0, 180);
  } catch {
    // The server-side fetcher validates the URL. Keep a safe fallback here for
    // deployments that do not expose that route and use direct CORS fetch.
  }
  const subtype = contentType.split("/", 2)[1]?.split(";", 1)[0] ?? "png";
  return `remote-image.${subtype.replace(/[^a-zA-Z0-9]/g, "") || "png"}`;
}

async function readImageResponse(response: Response, sourceURL: string): Promise<File> {
  if (!response.ok) {
    let reason = `image fetch failed (${response.status})`;
    try {
      const body = (await response.json()) as { error?: unknown };
      if (typeof body.error === "string" && body.error) reason = body.error;
    } catch {
      // Preserve the status-based error when the response is not JSON.
    }
    throw new Error(reason);
  }

  const contentType = ((response.headers.get("content-type") || "").split(";", 1)[0] ?? "").trim().toLowerCase();
  if (!contentType.startsWith("image/")) throw new Error("the URL did not return an image");
  const length = Number(response.headers.get("content-length"));
  if (Number.isFinite(length) && length > MAX_REMOTE_IMAGE_BYTES) {
    throw new Error("image exceeds the 100 MiB upload limit");
  }
  const blob = await response.blob();
  if (blob.size === 0 || blob.size > MAX_REMOTE_IMAGE_BYTES) {
    throw new Error("image exceeds the 100 MiB upload limit");
  }
  return new File([blob], filenameFromURL(sourceURL, contentType), { type: contentType });
}

/**
 * Download a remote image into a File before it enters the normal attachment
 * upload path. The same-origin route handles hosts without CORS headers. The
 * direct fallback keeps local desktop/API deployments working when that route
 * is unavailable.
 */
export async function downloadRemoteImage(sourceURL: string): Promise<File> {
  let parsedURL: URL;
  try {
    parsedURL = new URL(sourceURL);
  } catch {
    throw new Error("invalid image URL");
  }
  if ((parsedURL.protocol !== "http:" && parsedURL.protocol !== "https:") || parsedURL.username || parsedURL.password) {
    throw new Error("image URL must use http or https");
  }

  let proxyError: Error | null = null;
  try {
    const response = await fetch("/api/fetch-image", {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({ url: sourceURL }),
    });
    if (response.status !== 404 && response.status !== 405) {
      return readImageResponse(response, sourceURL);
    }
    proxyError = new Error(`image proxy unavailable (${response.status})`);
  } catch (error) {
    proxyError = error instanceof Error ? error : new Error("image proxy unavailable");
  }

  try {
    return readImageResponse(await fetch(sourceURL, { credentials: "omit" }), sourceURL);
  } catch (directError) {
    if (proxyError && /image proxy unavailable/.test(proxyError.message)) throw directError;
    throw proxyError ?? directError;
  }
}

export { MAX_REMOTE_IMAGE_BYTES };
