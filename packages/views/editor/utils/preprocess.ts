// Submodule imports, not the `@multica/ui/markdown` barrel: the collaboration
// server runs this in Node, and the barrel pulls in React renderers and CSS.
import { findCodeRanges, preprocessLinks } from "@multica/ui/markdown/linkify";
import { preprocessMentionShortcodes } from "@multica/ui/markdown/mentions";
import { preprocessFileCards } from "@multica/ui/markdown/file-cards";
import { preprocessIssueIdentifiers } from "@multica/ui/markdown/issue-identifiers";
import { stripChannelMediaMarkers } from "@multica/core/types/attachment-url";

const LATEX_DISPLAY_DELIMITER_RE = /\\\[([\s\S]*?)\\\]/g;
const LATEX_INLINE_DELIMITER_RE = /(?<!\\)\\\(([\s\S]*?)(?<!\\)\\\)/g;
// Some pasted Markdown escapes the dollar signs used for display math, which
// leaves `\\$$` as literal text and shifts every later `$$` delimiter. Only
// normalize line-only fences so a prose string containing a dollar amount is
// left untouched.
const ESCAPED_DOLLAR_DISPLAY_FENCE_RE = /(^|\r?\n)([ \t]*)\\+\$\$([ \t]*)(?=\r?\n|$)/g;

// A bare URL is promoted only when it identifies a known image format. This
// keeps ordinary links and image-like endpoints that return HTML or JSON as
// links.
const BARE_IMAGE_URL_LINE_RE = /^([ \t]*)(https?:\/\/[^\s<>"'`]+)([ \t]*)$/gm;
const STANDALONE_IMAGE_MARKDOWN_LINK_RE =
  /^([ \t]*)\[([^\]\n]+)\]\((<?https?:\/\/[^\s)>]+>?)\)([ \t]*)$/gm;
const IMAGE_EXTENSION_RE = /\.(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)(?:$|[?#])/i;
const IMAGE_FORMAT_QUERY_RE = /(?:^|[?&])(?:format|fm|mime|type|content-type)=(?:image(?:%2f|\/))?(?:avif|bmp|gif|ico|jpe?g|png|svg|webp)(?:&|$)/i;

// ChatGPT image links are stable image endpoints without a file extension.
// Keep this host-specific so a generic `purpose=inline` URL from another
// service is not guessed to be an image.
const INLINE_IMAGE_HOST_RE = /^images\.openai\.com$/i;

/** Whether an absolute public URL can be safely treated as an inline image. */
export function isPublicImageURL(rawURL: string): boolean {
  if (!/^https?:\/\//i.test(rawURL)) return false;
  try {
    const url = new URL(rawURL);
    return (
      IMAGE_EXTENSION_RE.test(url.pathname + url.search) ||
      IMAGE_FORMAT_QUERY_RE.test(url.search) ||
      (INLINE_IMAGE_HOST_RE.test(url.hostname) &&
        url.pathname.startsWith("/static-rsc-") &&
        url.searchParams.get("purpose") === "inline")
    );
  } catch {
    return false;
  }
}

/**
 * Promote standalone pasted image URLs to Markdown image nodes.
 * Restricting this to a line containing only the URL prevents prose such as
 * “see https://example.com/diagram.png for details” from becoming a block
 * image. Code blocks remain literal.
 */
export function preprocessImageLinks(markdown: string): string {
  if (!markdown || !/https?:\/\//i.test(markdown)) return markdown;
  let changed = false;
  const markdownLinkCodeRanges = findCodeRanges(markdown);
  const withMarkdownImages = markdown.replace(
    STANDALONE_IMAGE_MARKDOWN_LINK_RE,
    (line, indent: string, label: string, destination: string, trailing: string, offset: number) => {
      if (
        markdownLinkCodeRanges.some((range) => offset >= range.start && offset < range.end)
      ) {
        return line;
      }
      const rawURL = destination.startsWith("<") && destination.endsWith(">")
        ? destination.slice(1, -1)
        : destination;
      if (!isPublicImageURL(rawURL)) return line;
      changed = true;
      return `${indent}![](${destination})\n${indent}[${label}](${destination})${trailing}`;
    },
  );

  const bareImageCodeRanges = findCodeRanges(withMarkdownImages);
  const result = withMarkdownImages.replace(
    BARE_IMAGE_URL_LINE_RE,
    (line, indent: string, rawURL: string, trailing: string, offset: number) => {
      if (bareImageCodeRanges.some((range) => offset >= range.start && offset < range.end)) return line;
      if (!isPublicImageURL(rawURL)) return line;
      changed = true;
      return `${indent}![](${rawURL})${trailing}`;
    },
  );
  return changed ? result : markdown;
}

function looksLikeLatexExpression(value: string): boolean {
  return /\\[a-zA-Z]+|[_^{}]|[=]/u.test(value);
}

/**
 * Markdown authors commonly paste LaTeX display delimiters as `\[` and `\]`.
 * remark-math intentionally follows dollar-delimited Markdown, so normalize
 * clear equation blocks before either the readonly renderer or Tiptap parses
 * the source. Escaped Markdown links such as `\[label\](url)` stay untouched.
 */
function normalizeLatexDisplayMath(markdown: string): string {
  const withDollarFences = markdown.replace(
    ESCAPED_DOLLAR_DISPLAY_FENCE_RE,
    (_match, prefix: string, indent: string, trailing: string) =>
      `${prefix}${indent}$$${trailing}`,
  );

  const withDisplayMath = withDollarFences.replace(
    LATEX_DISPLAY_DELIMITER_RE,
    (match, expression: string, offset: number, source: string) => {
      const after = source.slice(offset + match.length);
      if (/^\s*\(/u.test(after) || !looksLikeLatexExpression(expression)) return match;
      const body = expression.trim();
      return `$$\n${body}\n$$`;
    },
  );

  // CommonMark consumes a single backslash before `(` or `)` as an escape
  // before remark plugins can see it. Double only the delimiters so the
  // inline-delimiter plugin receives the original `\(...\)` pair while TeX
  // commands inside the expression keep their original backslashes.
  return withDisplayMath.replace(
    LATEX_INLINE_DELIMITER_RE,
    (_match, expression: string) => `\\\\(${expression}\\\\)`,
  );
}

/**
 * Preprocess a markdown string before loading into Tiptap via contentType: 'markdown'.
 *
 * This is the ONLY transform applied before @tiptap/markdown parses the content.
 * It does NOT convert to HTML — that was the old markdownToHtml.ts pipeline which
 * was deleted in the April 2026 refactor.
 *
 * String→string transforms on raw Markdown:
 * 1. Legacy mention shortcodes [@ id="..." label="..."] → [@Label](mention://member/id)
 *    (old serialization format in database, migrated on read)
 * 2. (readonly only) Bare issue identifiers MUL-123 → [MUL-123](mention://issue/MUL-123)
 * 3. Raw URLs → markdown links via linkify-it (so they render as clickable Link nodes)
 * 4. File card syntax (new !file[name](url) + legacy [name](cdnUrl)) → HTML div for
 *    fileCard node parsing
 *
 * Shared by the Tiptap editor and the read-only react-markdown renderer so both
 * linkify identically. `autolinkIssueIdentifiers` is the one deliberate
 * asymmetry: it is OPT-IN and MUST stay off for the editable Tiptap path, since
 * rewriting a bare identifier there would create a mention node whose id is the
 * identifier string (not a real UUID) and corrupt the saved markdown. Only the
 * readonly renderer (which resolves the identifier to a UUID at render time)
 * passes it.
 *
 * `cdnDomain` is an explicit parameter rather than an imperative
 * `configStore.getState()` read inside this function. The CDN config arrives
 * asynchronously after auth, so a one-shot read made this transform silently
 * time-dependent: content rendered before the config landed kept its legacy CDN
 * links as plain anchors forever, because nothing re-ran the transform. Passing
 * the value in lets a reactive caller (RichContent, which subscribes to the
 * store) put it in its memo dependencies, while a one-shot caller (the Tiptap
 * editor, which preprocesses once at load) can still read the store itself.
 */
export function preprocessMarkdown(
  markdown: string,
  opts: { cdnDomain: string; autolinkIssueIdentifiers?: boolean },
): string {
  if (!markdown) return "";
  const { cdnDomain } = opts;
  // Channel-media provenance is persisted for optimistic merge safety, not
  // authored content. Remove only this namespaced comment before either the
  // editable Tiptap parser or readonly renderer sees it; the ContentEditor
  // separately retains the raw controlled value as its server merge base.
  const visibleMarkdown = normalizeLatexDisplayMath(stripChannelMediaMarkers(markdown));
  const step1 = preprocessMentionShortcodes(visibleMarkdown);
  const step2 = opts?.autolinkIssueIdentifiers
    ? preprocessIssueIdentifiers(step1)
    : step1;
  const step3 = preprocessImageLinks(step2);
  const step4 = preprocessLinks(step3);
  const step5 = preprocessFileCards(step4, cdnDomain);
  return step5;
}
