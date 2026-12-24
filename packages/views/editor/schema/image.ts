/**
 * image node schema and Markdown codec, without the React NodeView, so the
 * collaboration server can parse and serialize documents in Node.
 */
import Image from "@tiptap/extension-image";
import { escapeMarkdownLabel } from "../utils/escape-markdown-label";
import {
  DEFAULT_IMAGE_ALIGNMENT,
  isImageAlignment,
} from "../image-alignment";

function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/"/g, "&quot;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

function unescapeHtmlAttr(value: string): string {
  return value
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");
}

function parseHtmlAttrMap(rawAttrs: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
  let match: RegExpExecArray | null;
  while ((match = attrRe.exec(rawAttrs)) !== null) {
    const key = match[1]!.toLowerCase();
    const val = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = unescapeHtmlAttr(val);
  }
  return attrs;
}

function parsePositiveInt(raw: string | null | undefined): number | null {
  if (!raw) return null;
  const n = parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : null;
}

const STANDALONE_IMG_RE = /^[ \t]{0,3}<img\s+([^>]+?)\s*\/?>[ \t]*(?:\n|$)/i;
const STANDALONE_IMG_FIND_RE = /^[ \t]{0,3}<img\s+/im;

export const ImageSchema = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      uploading: {
        default: false,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.uploading ? { "data-uploading": "" } : {},
        parseHTML: (el: HTMLElement) => el.hasAttribute("data-uploading"),
      },
      // The upload this placeholder belongs to — the same value the draft
      // store knows as `clientUploadId`. Lets a settle arriving at a mount
      // that did not start the upload find the node to replace. Render-only,
      // and cleared once the node holds a real URL.
      uploadId: {
        default: null,
        rendered: false,
      },
      // User-chosen display width (px) from edge drag-resize. Distinct from
      // intrinsic upload `width`/`height`: only serialized when explicitly set
      // so untouched images stay plain `![alt](src)` Markdown.
      displayWidth: {
        default: null,
        renderHTML: (attrs: Record<string, unknown>) =>
          typeof attrs.displayWidth === "number" && attrs.displayWidth > 0
            ? { "data-display-width": Math.round(attrs.displayWidth) }
            : {},
        parseHTML: (el: HTMLElement) => {
          const explicit = parsePositiveInt(el.getAttribute("data-display-width"));
          if (explicit) return explicit;
          // An HTML `<img width="480" />` written by renderMarkdown carries
          // `width` without `height`; intrinsic upload tags carry both.
          if (el.hasAttribute("width") && !el.hasAttribute("height")) {
            return parsePositiveInt(el.getAttribute("width"));
          }
          return null;
        },
      },
      alignment: {
        default: DEFAULT_IMAGE_ALIGNMENT,
        renderHTML: (attrs: Record<string, unknown>) =>
          isImageAlignment(attrs.alignment) && attrs.alignment !== DEFAULT_IMAGE_ALIGNMENT
            ? { "data-align": attrs.alignment }
            : {},
        parseHTML: (el: HTMLElement) => {
          const value = el.getAttribute("data-align") ?? el.getAttribute("align");
          return isImageAlignment(value) ? value : DEFAULT_IMAGE_ALIGNMENT;
        },
      },
      // Intrinsic pixel dimensions, captured on upload (file-upload.ts). The
      // browser uses width/height on <img> to compute aspect-ratio and reserve
      // the box before the image decodes, so inserting an image causes no
      // layout shift (and the post-insert scrollIntoView stays correct). Not
      // serialized to markdown — `renderMarkdown` only emits src/alt/title — so
      // round-trips stay clean.
      width: {
        default: null,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.width ? { width: attrs.width as number } : {},
        parseHTML: (el: HTMLElement) => {
          const w = parseInt(el.getAttribute("width") || "", 10);
          return Number.isFinite(w) ? w : null;
        },
      },
      height: {
        default: null,
        renderHTML: (attrs: Record<string, unknown>) =>
          attrs.height ? { height: attrs.height as number } : {},
        parseHTML: (el: HTMLElement) => {
          const h = parseInt(el.getAttribute("height") || "", 10);
          return Number.isFinite(h) ? h : null;
        },
      },
    };
  },

  // Parse standalone `<img src="..." alt="..." title="..." width="480" />`
  // emitted for resized images in pure JS so Node codec & browser match 1:1.
  markdownTokenizer: {
    name: "image",
    level: "block" as const,
    start(src: string) {
      return src.search(STANDALONE_IMG_FIND_RE);
    },
    tokenize(src: string) {
      const match = src.match(STANDALONE_IMG_RE);
      if (!match) return undefined;
      const attrs = parseHtmlAttrMap(match[1] ?? "");
      if (!attrs.src) return undefined;
      const displayWidth = parsePositiveInt(attrs.width);
      const height = parsePositiveInt(attrs.height);
      const alignment = isImageAlignment(attrs["data-align"] ?? attrs.align)
        ? (attrs["data-align"] ?? attrs.align)
        : DEFAULT_IMAGE_ALIGNMENT;
      return {
        type: "image",
        resizedImage: true,
        raw: match[0],
        attributes: {
          src: attrs.src,
          alt: attrs.alt ?? null,
          title: attrs.title ?? null,
          width: displayWidth,
          height,
          displayWidth,
          alignment,
        },
      };
    },
  },

  parseMarkdown(token: any, helpers: any) {
    if (token.resizedImage) {
      return helpers.createNode("image", token.attributes);
    }
    return Image.config.parseMarkdown?.call(this, token, helpers);
  },

  renderMarkdown: (node: any) => {
    const src = node.attrs?.src || "";
    // Same rule as fileCard: an in-flight placeholder is not content. Its src
    // is a process-local `blob:` URL that expires on reload, so emitting it
    // would put a dead link in the persisted draft. This replaces the
    // after-the-fact regex scrub ContentEditor used to run on every serialise.
    if (node.attrs?.uploading === true || !src) return "";
    const rawAlt = String(node.attrs?.alt || "");
    const title = node.attrs?.title ? String(node.attrs.title) : "";
    const displayWidth =
      typeof node.attrs?.displayWidth === "number" &&
      Number.isFinite(node.attrs.displayWidth) &&
      node.attrs.displayWidth > 0
        ? Math.round(node.attrs.displayWidth)
        : null;
    const alignment = isImageAlignment(node.attrs?.alignment)
      ? node.attrs.alignment
      : DEFAULT_IMAGE_ALIGNMENT;

    if (displayWidth !== null || alignment !== DEFAULT_IMAGE_ALIGNMENT) {
      const parts = [
        `src="${escapeHtmlAttr(src)}"`,
        `alt="${escapeHtmlAttr(rawAlt)}"`,
      ];
      if (title) parts.push(`title="${escapeHtmlAttr(title)}"`);
      if (displayWidth !== null) parts.push(`width="${displayWidth}"`);
      if (alignment !== DEFAULT_IMAGE_ALIGNMENT) parts.push(`data-align="${alignment}"`);
      return `<img ${parts.join(" ")} />`;
    }

    const alt = escapeMarkdownLabel(rawAlt);
    if (title) {
      const escapedTitle = title.replace(/\\/g, "\\\\").replace(/"/g, '\\"');
      return `![${alt}](${src} "${escapedTitle}")`;
    }
    return `![${alt}](${src})`;
  },
}).configure({
  inline: false,
  allowBase64: false,
});
