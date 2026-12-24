// @vitest-environment node

import { describe, expect, it, vi } from "vitest";
import type { lookup } from "node:dns/promises";
import { proxyRemoteImage } from "./remote-image-proxy";

function request(url: string): Request {
  return new Request("https://app.test/api/fetch-image", {
    method: "POST",
    headers: { cookie: "multica_logged_in=1", "content-type": "application/json" },
    body: JSON.stringify({ url }),
  });
}

describe("proxyRemoteImage", () => {
  it("rejects loopback targets before making a request", async () => {
    const fetchImpl = vi.fn();
    const response = await proxyRemoteImage(request("http://127.0.0.1:8080/image.png"), { fetchImpl });
    expect(response.status).toBe(400);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("follows a validated redirect and returns image bytes", async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(null, { status: 302, headers: { location: "https://cdn.example/image" } }))
      .mockResolvedValueOnce(new Response(new Uint8Array([137, 80, 78, 71]), {
        status: 200,
        headers: { "content-type": "image/png" },
      }));
    const lookupImpl = vi.fn(async (_hostname: string, _options: { all: true; verbatim: true }) => [
      { address: "93.184.216.34", family: 4 },
    ]) as unknown as typeof lookup;

    const response = await proxyRemoteImage(request("https://example.com/start"), { fetchImpl, lookupImpl });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("content-disposition")).toContain('filename="image"');
    expect(new Uint8Array(await response.arrayBuffer())).toEqual(new Uint8Array([137, 80, 78, 71]));
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("rejects HTML masquerading as an image URL", async () => {
    const fetchImpl = vi.fn().mockResolvedValue(new Response("<html />", {
      status: 200,
      headers: { "content-type": "text/html" },
    }));
    const response = await proxyRemoteImage(request("https://example.com/not-image"), { fetchImpl });
    expect(response.status).toBe(415);
  });
});
