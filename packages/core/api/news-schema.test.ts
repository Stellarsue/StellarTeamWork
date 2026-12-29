import { describe, expect, it } from "vitest";
import { EMPTY_NEWS_SEARCH_RESPONSE, NewsSearchResponseSchema } from "./schemas";

describe("NewsSearchResponseSchema", () => {
  it("fills missing collections and maps wire fields to camelCase", () => {
    const parsed = NewsSearchResponseSchema.parse({
      query: "AI",
      articles: [{ title: "Headline", url: "https://example.test", published_at: "2026-12-29T00:00:00Z" }],
      providers: [{ name: "tavily", status: "ok", count: 1, duration_ms: 42 }],
      total: 1,
    });

    expect(parsed.articles[0]).toMatchObject({
      title: "Headline",
      publishedAt: "2026-12-29T00:00:00Z",
      imageUrl: "",
    });
    expect(parsed.providers[0]).toMatchObject({ name: "tavily", durationMs: 42 });
  });

  it("uses a safe fallback for malformed response values", () => {
    const parsed = NewsSearchResponseSchema.parse({ query: 42, articles: null, providers: null, total: -1 });
    expect(parsed.query).toBe("");
    expect(parsed.articles).toEqual([]);
    expect(parsed.providers).toEqual([]);
    expect(parsed.total).toBe(0);
    expect(EMPTY_NEWS_SEARCH_RESPONSE).toEqual({ query: "", articles: [], providers: [], total: 0 });
  });
});
