/**
 * Inline label parsing (design spec §8.4, markdown-contract §3).
 *
 * Labels are raw Markdown source. This module splits a label into display
 * segments — plain text, internal links, and direct embeds — with exact
 * source offsets so navigation and rendering stay lossless. It parses
 * nothing else: inline formatting inside plain segments is rendered by the
 * Obsidian renderer in display mode, and shown raw in edit mode.
 */

export type LabelSegment =
  | { kind: "text"; text: string; from: number; to: number }
  | {
      kind: "wikilink";
      /** Raw inner text between the brackets, e.g. `Note`, `Note|alias`. */
      inner: string;
      target: string;
      alias?: string;
      hasHeading: boolean;
      hasBlock: boolean;
      from: number;
      to: number;
    }
  | {
      kind: "embed";
      /** Inner text after `!`, e.g. `image.png`, `Note`, `img.png|320`. */
      inner: string;
      target: string;
      size?: { width?: number; height?: number };
      from: number;
      to: number;
    };

const WIKILINK = /\[\[([^[\]]+?)\]\]/g;

/** Parses `target|alias`, `target#heading`, `target^block` shapes. */
function splitLink(inner: string): {
  target: string;
  alias?: string;
  hasHeading: boolean;
  hasBlock: boolean;
} {
  const pipe = inner.indexOf("|");
  const body = pipe >= 0 ? inner.slice(0, pipe) : inner;
  const alias = pipe >= 0 ? inner.slice(pipe + 1) : undefined;
  const hasBlock = body.includes("^");
  const hasHeading = body.includes("#") && !hasBlock;
  return { target: body, alias, hasHeading, hasBlock };
}

/** Parses `|320` / `|320x240` embed size suffixes (design spec §8.4). */
function splitEmbedSize(inner: string): {
  inner: string;
  size?: { width?: number; height?: number };
} {
  const pipe = inner.lastIndexOf("|");
  if (pipe < 0) return { inner };
  const sizePart = inner.slice(pipe + 1).trim();
  const match = /^(\d+)(?:x(\d+))?$/.exec(sizePart);
  if (!match) return { inner };
  return {
    inner: inner.slice(0, pipe),
    size: {
      width: match[1] ? Number(match[1]) : undefined,
      height: match[2] ? Number(match[2]) : undefined,
    },
  };
}

export function parseLabel(raw: string): LabelSegment[] {
  const segments: LabelSegment[] = [];
  let cursor = 0;
  for (const match of raw.matchAll(WIKILINK)) {
    const from = match.index;
    if (from > cursor) {
      segments.push({ kind: "text", text: raw.slice(cursor, from), from: cursor, to: from });
    }
    const inner = match[1];
    const to = from + match[0].length;
    if (from > 0 && raw[from - 1] === "!") {
      // Embed: the '!' belongs to the segment.
      const sized = splitEmbedSize(inner);
      segments.push({
        kind: "embed",
        inner: sized.inner,
        target: sized.inner,
        size: sized.size,
        from: from - 1,
        to,
      });
    } else {
      const link = splitLink(inner);
      segments.push({ kind: "wikilink", inner, from, to, ...link });
    }
    cursor = to;
  }
  if (cursor < raw.length) {
    segments.push({ kind: "text", text: raw.slice(cursor), from: cursor, to: raw.length });
  }
  return segments;
}
