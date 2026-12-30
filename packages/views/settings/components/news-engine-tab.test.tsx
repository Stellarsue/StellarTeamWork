// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderWithI18n } from "../../test/i18n";
import { NewsEngineTab } from "./news-engine-tab";

const h = vi.hoisted(() => ({
  searchNews: vi.fn(),
  getNewsEngineConfig: vi.fn(),
  updateNewsEngineConfig: vi.fn(),
  errorCode: vi.fn(),
}));

vi.mock("@multica/core/api", () => ({
  api: h,
  errorCode: h.errorCode,
}));
vi.mock("@multica/core/paths", () => ({
  useCurrentWorkspace: () => ({ id: "workspace-1", name: "Acme" }),
}));

describe("NewsEngineTab", () => {
  afterEach(cleanup);

  beforeEach(() => {
    h.searchNews.mockReset();
    h.getNewsEngineConfig.mockReset();
    h.updateNewsEngineConfig.mockReset();
    h.errorCode.mockReset();
    h.getNewsEngineConfig.mockResolvedValue({
      provider: "",
      endpoint: "",
      configured: false,
      apiKeyConfigured: false,
      source: "",
    });
    h.searchNews.mockResolvedValue({
      query: "AI",
      articles: [
        {
          title: "AI headline",
          url: "https://example.test/news",
          description: "A matching article",
          content: "",
          source: "Example News",
          publishedAt: "2026-12-29T00:00:00Z",
          imageUrl: "",
          provider: "tavily",
        },
      ],
      providers: [{
        name: "Tavily",
        provider: "tavily",
        status: "ok",
        count: 1,
        durationMs: 42,
      }],
      total: 1,
    });
  });

  it("sends the search options and renders aggregated results", async () => {
    renderWithI18n(<NewsEngineTab />);
    await waitFor(() =>
      expect((screen.getByLabelText("Endpoint (optional)") as HTMLInputElement).value).toBe("https://api.tavily.com/search"),
    );
    fireEvent.change(screen.getByLabelText("Keywords"), { target: { value: " AI " } });
    fireEvent.click(screen.getByRole("button", { name: "Search news" }));

    await waitFor(() =>
      expect(h.searchNews).toHaveBeenCalledWith({
        query: "AI",
        language: "zh",
        days: 7,
        maxResults: 20,
      }),
    );
    expect(await screen.findByText("AI headline")).toBeInTheDocument();
    expect(screen.getByText("Example News")).toBeInTheDocument();
    expect(screen.getByText(/1 results/)).toBeInTheDocument();
  });

  it("explains when the server has no news provider configured", async () => {
    h.searchNews.mockRejectedValue(new Error("news search is not configured"));
    h.errorCode.mockReturnValue("news_search_unavailable");

    renderWithI18n(<NewsEngineTab />);
    fireEvent.change(screen.getByLabelText("Keywords"), { target: { value: "AI" } });
    fireEvent.click(screen.getByRole("button", { name: "Search news" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "News search is not configured. A workspace admin can add a provider key in this page.",
    );
  });
});
