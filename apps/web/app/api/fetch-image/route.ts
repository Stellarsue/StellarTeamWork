import { proxyRemoteImage } from "@/platform/remote-image-proxy";

export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const cookie = request.headers.get("cookie") ?? "";
  if (!request.headers.has("authorization") && !/(^|;\s*)multica_logged_in=/.test(cookie)) {
    return Response.json({ error: "authentication required" }, { status: 401 });
  }
  return proxyRemoteImage(request);
}
