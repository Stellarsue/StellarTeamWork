// @vitest-environment node

import { describe, expect, it } from "vitest";
import { isPublicImageURL, preprocessImageLinks, preprocessMarkdown } from "./preprocess";

describe("preprocessImageLinks", () => {
  it("promotes standalone public image URLs", () => {
    const first = "https://cdn.example.com/first.png";
    const second = "https://images.example.com/second.jpeg?download=1";

    expect(preprocessImageLinks(`${first}\n\n${second}`)).toBe(
      `![](${first})\n\n![](${second})`,
    );
  });

  it("recognizes explicit image formats in query parameters", () => {
    expect(isPublicImageURL("https://cdn.example.com/image?format=image%2Fwebp")).toBe(true);
    expect(isPublicImageURL("https://cdn.example.com/image?format=webp")).toBe(true);
    expect(isPublicImageURL("https://cdn.example.com/image?format=json")).toBe(false);
  });

  it("recognizes ChatGPT inline image endpoints without file extensions", () => {
    expect(
      isPublicImageURL("https://images.openai.com/static-rsc-4/image-token?purpose=inline"),
    ).toBe(true);
    expect(
      isPublicImageURL("https://images.openai.com/static-rsc-4/image-token?purpose=download"),
    ).toBe(false);
  });

  it("leaves ordinary links, prose and code literal", () => {
    const image = "https://cdn.example.com/diagram.png";
    const source = [
      "See https://cdn.example.com/diagram.png for details.",
      "",
      "```",
      image,
      "```",
      "",
      "https://example.com/readme",
    ].join("\n");

    expect(preprocessImageLinks(source)).toBe(source);
  });

  it("runs before ordinary URL linkification", () => {
    const image = "https://cdn.example.com/diagram.png";
    expect(preprocessMarkdown(image, { cdnDomain: "" })).toBe(`![](${image})`);
  });

  it("promotes a standalone titled image link and keeps the source link", () => {
    const image = "https://images.openai.com/static-rsc-4/image-token?purpose=inline";
    expect(preprocessImageLinks(`[Reference image](${image})`)).toBe(
      `![](${image})\n[Reference image](${image})`,
    );
  });

  it("does not rewrite titled image links inside code blocks", () => {
    const image = "https://images.openai.com/static-rsc-4/image-token?purpose=inline";
    const source = `\`\`\`md\n[Reference image](${image})\n\`\`\``;
    expect(preprocessImageLinks(source)).toBe(source);
  });
});
