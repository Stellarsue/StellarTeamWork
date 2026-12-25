// @vitest-environment node

import { describe, expect, it } from "vitest";

import { preprocessMarkdown } from "./preprocess";

describe("preprocessMarkdown channel-media provenance", () => {
  it("keeps the image visible while hiding its merge marker", () => {
    const id = "22222222-2222-4222-8222-222222222222";
    const image = `![](/api/attachments/${id}/download)`;
    const marker = `<!-- multica:channel-media:${id} -->`;

    const result = preprocessMarkdown(`${image}\n\n${marker}`, { cdnDomain: "" });

    expect(result).toContain(image);
    expect(result).not.toContain("multica:channel-media");
  });

  it("normalizes escaped LaTeX display delimiters without changing Markdown links", () => {
    const source = [
      String.raw`\[ B_{chip}=A B_{world} \]`,
      "",
      String.raw`\[项目说明\](C:/docs/project.md)`,
    ].join("\n");

    const result = preprocessMarkdown(source, { cdnDomain: "" });

    expect(result).toContain("$$\nB_{chip}=A B_{world}\n$$");
    expect(result).toContain(String.raw`\[项目说明\](C:/docs/project.md)`);
  });

  it("normalizes dollar display fences that were escaped during paste", () => {
    const source = [
      String.raw`\$$`,
      String.raw`\mathbf{m} = \mathbf{M} V`,
      "$$",
      "",
      "| 符号 | 含义 |",
      "| --- | --- |",
      "| m | 磁偶极矩 |",
    ].join("\n");

    const result = preprocessMarkdown(source, { cdnDomain: "" });

    expect(result).toContain("$$\n\\mathbf{m} = \\mathbf{M} V\n$$");
    expect(result).toContain("| 符号 | 含义 |");
    expect(result).not.toContain(String.raw`\$$`);
  });
});
