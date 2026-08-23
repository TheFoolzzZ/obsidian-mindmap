/**
 * Frontmatter fence detection and minimal safe `tags` interpretation.
 * The plugin never rewrites YAML bytes; it only needs to know whether the
 * block can be safely interpreted (markdown-contract §5 MALFORMED_FRONTMATTER).
 */
import type { SourceRange } from "./types";

export interface FrontmatterInfo {
  range: SourceRange;
  /** True when the file carries the mindmap trigger through YAML tags. */
  hasTriggerTag: boolean;
}

/**
 * Minimal YAML `tags` reader. Accepts exactly the two shapes Obsidian users
 * write for the trigger:
 *
 *   tags: [mindmap, other]
 *   tags:
 *     - mindmap
 *
 * Anything else that cannot be safely interpreted (unclosed flow sequence,
 * non-list scalar where a list is required) is malformed for our purposes.
 */
export function interpretFrontmatterTags(
  yamlText: string,
): { ok: true; tags: string[] } | { ok: false } {
  const lines = yamlText.split(/\r?\n/);
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (/^\s*#/.test(line)) continue; // comment
    const match = /^tags:\s*(.*)$/.exec(line);
    if (!match) continue;

    const inline = match[1].trim();
    if (inline === "") {
      // Block list form: following `- item` lines.
      const tags: string[] = [];
      for (let j = i + 1; j < lines.length; j++) {
        const item = /^\s+-\s*(.+?)\s*$/.exec(lines[j]);
        if (!item) break;
        tags.push(item[1]);
      }
      return { ok: true, tags };
    }
    if (inline.startsWith("[") && inline.endsWith("]")) {
      const inner = inline.slice(1, -1).trim();
      if (inner === "") return { ok: true, tags: [] };
      return { ok: true, tags: inner.split(",").map((t) => t.trim()) };
    }
    // tags: mindmap — single scalar is legal YAML; treat as one tag.
    if (/^[^\s#[\]{}'",]+/.test(inline)) {
      return { ok: true, tags: [inline] };
    }
    return { ok: false };
  }
  return { ok: true, tags: [] };
}

/**
 * Locates the frontmatter block. Returns:
 * - `malformed` when an opening `---` has no closing fence line;
 * - `found` with range and tag interpretation;
 * - `none` when the document does not start with a fence.
 */
export function findFrontmatter(
  source: string,
):
  | { kind: "none" }
  | { kind: "malformed"; from: number; to: number }
  | { kind: "found"; info: FrontmatterInfo; yamlText: string } {
  const open = /^---[ \t]*\r?\n/.exec(source);
  if (!open) return { kind: "none" };

  const firstLineEnd = open[0].length;

  const rest = source.slice(firstLineEnd);
  const closing = /^(---|\.\.\.)[ \t]*(\r?\n|$)/m.exec(rest);
  if (!closing || closing.index === undefined) {
    return { kind: "malformed", from: 0, to: source.length };
  }
  // A closing fence must start at column 0; the regex above is already
  // anchored to line starts via the m flag.
  const yamlEnd = firstLineEnd + closing.index;
  const yamlText = source.slice(firstLineEnd, yamlEnd);
  const blockEnd = yamlEnd + closing[0].length;
  const tags = interpretFrontmatterTags(yamlText);
  if (!tags.ok) return { kind: "malformed", from: 0, to: blockEnd };

  return {
    kind: "found",
    yamlText,
    info: {
      range: { from: 0, to: blockEnd },
      hasTriggerTag: tags.tags.includes("mindmap"),
    },
  };
}

/** Line number (1-based) of an offset. */
export function lineOfOffset(source: string, offset: number): number {
  let line = 1;
  for (let i = 0; i < offset && i < source.length; i++) {
    if (source[i] === "\n") line++;
  }
  return line;
}
