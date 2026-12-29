// @vitest-environment node

import { describe, expect, it } from "vitest";
import { collectWebResearch } from "./web-research-sidebar";

describe("collectWebResearch", () => {
  it("turns nested web_search JSON into a research step with linked sources", () => {
    const steps = collectWebResearch([
      {
        seq: 1,
        type: "tool_use",
        tool: "web_search",
        input: { query: "latest AI news" },
        callId: "call-1",
      },
      {
        seq: 2,
        type: "tool_result",
        tool: "web_search",
        callId: "call-1",
        output: JSON.stringify({ results: { results: [
          { title: "A Sonnet for Another Machine", url: "https://openai.com/news/sonnet", image_url: "https://openai.com/icon.png" },
          { title: "Cell2Gemma", url: "https://blog.google/technology/ai/cell2gemma/", description: "A short summary" },
        ] } }),
      },
    ]);

    expect(steps).toHaveLength(1);
    expect(steps[0]).toMatchObject({
      query: "latest AI news",
      status: "complete",
      sources: [
        { title: "A Sonnet for Another Machine", url: "https://openai.com/news/sonnet" },
        { title: "Cell2Gemma", url: "https://blog.google/technology/ai/cell2gemma/", snippet: "A short summary" },
      ],
    });
  });

  it("keeps a search visible while its result is still streaming", () => {
    expect(
      collectWebResearch([
        { seq: 5, type: "tool_use", tool: "web_search", input: { query: "research" } },
      ]),
    ).toEqual([
      expect.objectContaining({ query: "research", status: "running", sources: [] }),
    ]);
  });

  it("falls back to markdown links and result-only records", () => {
    const steps = collectWebResearch([
      { seq: 7, type: "tool_result", tool: "web_search", output: "[Source A](https://example.com/a)" },
    ]);
    expect(steps[0]?.sources[0]).toMatchObject({ title: "Source A", url: "https://example.com/a" });
  });
});
