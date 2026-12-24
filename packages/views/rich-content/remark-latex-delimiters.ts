import type { PhrasingContent, Root, Text } from "mdast";
import type { InlineMath } from "mdast-util-math";
import { visit } from "unist-util-visit";

const INLINE_LATEX_RE = /\\\(([\s\S]*?)\\\)/g;

function text(value: string): Text {
  return { type: "text", value };
}

function inlineMath(value: string): InlineMath {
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

function splitInlineLatex(value: string): PhrasingContent[] | null {
  const replacement: PhrasingContent[] = [];
  let consumed = 0;
  let found = false;

  for (const match of value.matchAll(INLINE_LATEX_RE)) {
    const expression = match[1]?.trim();
    const start = match.index;
    if (!expression || start == null) continue;

    if (start > consumed) replacement.push(text(value.slice(consumed, start)));
    replacement.push(inlineMath(expression));
    consumed = start + match[0].length;
    found = true;
  }

  if (!found) return null;
  if (consumed < value.length) replacement.push(text(value.slice(consumed)));
  return replacement;
}

/** Parse the LaTeX `\(...\)` inline form alongside dollar-delimited math. */
export function remarkLatexDelimiters() {
  return (tree: Root) => {
    visit(tree, "text", (node, index, parent) => {
      if (index == null || parent == null) return;
      const replacement = splitInlineLatex(node.value);
      if (!replacement) return;
      parent.children.splice(index, 1, ...replacement);
    });
  };
}
