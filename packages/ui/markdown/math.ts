import { findCodeRanges, findMarkdownLinkRanges, type CodeRange } from "./linkify";

const LATEX_DISPLAY_DELIMITER_RE = /\\\[([\s\S]*?)\\\]/g;
const LATEX_INLINE_DELIMITER_RE = /(?<!\\)\\\(([\s\S]*?)(?<!\\)\\\)/g;
const ESCAPED_DOLLAR_FENCE_RE = /\\+\$\$/g;

interface MarkdownNode {
  type?: string;
  value?: string;
  children?: MarkdownNode[];
  [key: string]: unknown;
}

interface LiteralRanges {
  code: CodeRange[];
  links: CodeRange[];
}

function isInside(offset: number, ranges: CodeRange[]): boolean {
  return ranges.some((range) => offset >= range.start && offset < range.end);
}

/**
 * Scan code and link ranges without treating an escaped display fence as a
 * real math range. The replacement keeps every character offset unchanged.
 */
function literalRanges(markdown: string): LiteralRanges {
  const scanSource = markdown.replace(/\\+\$\$|\$\$/g, (match) => "x".repeat(match.length));
  let code: CodeRange[] = [];
  let links: CodeRange[] = [];
  try {
    code = findCodeRanges(scanSource);
  } catch {
    // Malformed Markdown should remain renderable as text.
  }
  try {
    links = findMarkdownLinkRanges(markdown);
  } catch {
    // The normalizer must never make a malformed link prevent rendering.
  }
  return { code, links };
}

function isLiteral(offset: number, ranges: LiteralRanges): boolean {
  return isInside(offset, ranges.code) || isInside(offset, ranges.links);
}

function looksLikeLatexExpression(value: string): boolean {
  return /\\[a-zA-Z]+|[_^{}]|[=]/u.test(value);
}

/**
 * Normalize the LaTeX forms commonly emitted by pasted assistant output.
 *
 * `remark-math` understands dollar-delimited math. Some Markdown producers
 * escape those delimiters as `\$$`, and others use `\[...\]` or `\(...\)`.
 * Code blocks and Markdown links are left literal while the display and
 * inline forms are adapted for the renderer.
 */
export function normalizeLatexDisplayMath(markdown: string): string {
  if (!markdown || !/[\\$]/u.test(markdown)) return markdown;

  const dollarRanges = literalRanges(markdown);
  const withDollarFences = markdown.replace(
    ESCAPED_DOLLAR_FENCE_RE,
    (match: string, offset: number) =>
      isLiteral(offset, dollarRanges) ? match : "$$",
  );

  const displayRanges = literalRanges(withDollarFences);
  const withDisplayMath = withDollarFences.replace(
    LATEX_DISPLAY_DELIMITER_RE,
    (match: string, expression: string, offset: number, source: string) => {
      if (isLiteral(offset, displayRanges)) return match;
      const after = source.slice(offset + match.length);
      if (/^\s*\(/u.test(after) || !looksLikeLatexExpression(expression)) return match;
      const body = expression.trim();
      return `$$\n${body}\n$$`;
    },
  );

  const inlineRanges = literalRanges(withDisplayMath);
  return withDisplayMath.replace(
    LATEX_INLINE_DELIMITER_RE,
    (match: string, expression: string, offset: number) => {
      if (isLiteral(offset, inlineRanges)) return match;
      // CommonMark consumes a single backslash before `(` or `)` as an escape.
      // Doubling only the delimiters lets the inline adapter receive the pair
      // while preserving the TeX commands inside the expression.
      return `\\\\(${expression}\\\\)`;
    },
  );
}

function inlineMath(value: string): MarkdownNode {
  return {
    type: "inlineMath",
    value,
    data: {
      hName: "code",
      hProperties: { className: ["language-math", "math-inline"] },
      hChildren: [{ type: "text", value }],
    },
  };
}

function splitInlineLatex(value: string): MarkdownNode[] | null {
  const replacement: MarkdownNode[] = [];
  let consumed = 0;
  let found = false;

  for (const match of value.matchAll(/\\\(([\s\S]*?)\\\)/g)) {
    const expression = match[1]?.trim();
    const start = match.index;
    if (!expression || start == null) continue;

    if (start > consumed) replacement.push({ type: "text", value: value.slice(consumed, start) });
    replacement.push(inlineMath(expression));
    consumed = start + match[0].length;
    found = true;
  }

  if (!found) return null;
  if (consumed < value.length) replacement.push({ type: "text", value: value.slice(consumed) });
  return replacement;
}

function transformInlineLatex(node: MarkdownNode): void {
  if (!node.children) return;

  for (let index = 0; index < node.children.length; index++) {
    const child = node.children[index];
    if (child?.type === "text" && typeof child.value === "string") {
      const replacement = splitInlineLatex(child.value);
      if (!replacement) continue;
      node.children.splice(index, 1, ...replacement);
      index += replacement.length - 1;
      continue;
    }
    if (child) transformInlineLatex(child);
  }
}

/** Parse the escaped inline `\(...\)` form alongside dollar-delimited math. */
export function remarkLatexDelimiters() {
  return (tree: MarkdownNode) => transformInlineLatex(tree);
}
