/**
 * Math node schemas and Markdown codecs, without the KaTeX NodeViews, so the
 * collaboration server can parse and serialize documents in Node.
 */
import { Node, mergeAttributes } from "@tiptap/core";

export const InlineMathSchema = Node.create({
  name: "inlineMath",
  group: "inline",
  inline: true,
  atom: true,
  selectable: true,

  addAttributes() {
    return {
      expression: {
        default: "",
        rendered: false,
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'span[data-type="inline-math"]',
        getAttrs: (el) => ({
          expression: (el as HTMLElement).getAttribute("data-expression") ?? "",
        }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "span",
      mergeAttributes(HTMLAttributes, {
        "data-type": "inline-math",
        "data-expression": node.attrs.expression,
      }),
      node.attrs.expression,
    ];
  },

  markdownTokenizer: {
    name: "inlineMath",
    level: "inline" as const,
    start(src: string) {
      const escaped = String.raw`\\(`;
      const plain = String.raw`\(`;
      const escapedIndex = src.indexOf(escaped);
      const plainIndex = src.indexOf(plain);
      if (escapedIndex === -1) return plainIndex;
      if (plainIndex === -1) return escapedIndex;
      return Math.min(escapedIndex, plainIndex);
    },
    tokenize(src: string) {
      const escapedOpen = String.raw`\\(`;
      const plainOpen = String.raw`\(`;
      const escapedClose = String.raw`\\)`;
      const plainClose = String.raw`\)`;
      const open = src.startsWith(escapedOpen)
        ? escapedOpen
        : src.startsWith(plainOpen)
          ? plainOpen
          : null;
      if (!open) return undefined;

      const escapedCloseIndex = src.indexOf(escapedClose, open.length);
      const plainCloseIndex = src.indexOf(plainClose, open.length);
      let close = escapedCloseIndex;
      let closeLength = escapedClose.length;
      if (close === -1 || (plainCloseIndex !== -1 && plainCloseIndex < close)) {
        close = plainCloseIndex;
        closeLength = plainClose.length;
      }
      if (close === -1) return undefined;

      return {
        type: "inlineMath",
        raw: src.slice(0, close + closeLength),
        attributes: { expression: src.slice(open.length, close) },
      };
    },
  },

  parseMarkdown: (token: any, helpers: any) =>
    helpers.createNode("inlineMath", token.attributes),

  renderMarkdown: (node: any) => {
    const expression = String(node.attrs?.expression ?? "");
    return String.raw`\(${expression}\)`;
  },
});

export const BlockMathSchema = Node.create({
  name: "blockMath",
  group: "block",
  atom: true,
  code: true,
  defining: true,
  isolating: true,
  selectable: true,

  addAttributes() {
    return {
      expression: {
        default: "",
        rendered: false,
      },
    };
  },

  parseHTML() {
    return [
      {
        tag: 'div[data-type="block-math"]',
        getAttrs: (el) => ({
          expression: (el as HTMLElement).getAttribute("data-expression") ?? "",
        }),
      },
    ];
  },

  renderHTML({ node, HTMLAttributes }) {
    return [
      "div",
      mergeAttributes(HTMLAttributes, {
        "data-type": "block-math",
        "data-expression": node.attrs.expression,
      }),
      node.attrs.expression,
    ];
  },

  markdownTokenizer: {
    name: "blockMath",
    level: "block" as const,
    start(src: string) {
      return src.search(/^\$\$/m);
    },
    tokenize(src: string) {
      if (!src.startsWith("$$")) return undefined;
      const match = src.match(/^\$\$[ \t]*\n?([\s\S]+?)\n?\$\$(?:\n|$)/);
      if (!match) return undefined;
      return {
        type: "blockMath",
        raw: match[0],
        attributes: { expression: match[1] ?? "" },
      };
    },
  },

  parseMarkdown: (token: any, helpers: any) => {
    return helpers.createNode("blockMath", token.attributes);
  },

  renderMarkdown: (node: any) => {
    const expression = String(node.attrs?.expression ?? "");
    return `$$\n${expression}\n$$`;
  },
});
