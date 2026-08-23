/**
 * Source-positioned parser and validator. Normative sources:
 * - docs/specs/markdown-contract.md §2 (grammar), §4 (model), §5 (diagnostics)
 * - Design spec §7.1: parseMindmap(source): ParseResult
 *
 * The parser is pure: no DOM, no Obsidian APIs. It returns either a complete
 * source-positioned document or blocking diagnostics. Fail-closed: an invalid
 * or ambiguous document never reaches the editing layer.
 */
import { fromMarkdown } from "mdast-util-from-markdown";
import { frontmatter as frontmatterExtension } from "micromark-extension-frontmatter";
import { frontmatterFromMarkdown } from "mdast-util-frontmatter";
import type {
  Nodes as MdastNodes,
  List,
  ListItem,
  Heading,
} from "mdast";
import { findFrontmatter, lineOfOffset } from "./frontmatter";
import { detectEol, eolAt, lineEnd, lineStart } from "@/shared/text";
import { assignEphemeralKeys } from "@/model/ephemeral-key";
import type {
  Diagnostic,
  DiagnosticCode,
  MindmapDocument,
  MindmapNode,
  ParseResult,
  SourceRange,
} from "./types";
import { TRIGGER_TAG } from "@/shared/constants";

function diagnostic(
  code: DiagnosticCode,
  message: string,
  line: number,
  extra?: { range?: SourceRange; recovery?: string; blocking?: boolean },
): Diagnostic {
  return {
    code,
    message,
    line,
    range: extra?.range,
    recovery: extra?.recovery,
    blocking: extra?.blocking ?? true,
  };
}

function pos(node: MdastNodes): SourceRange {
  const p = node.position;
  if (!p) return { from: 0, to: 0 };
  return { from: p.start.offset ?? 0, to: p.end.offset ?? 0 };
}

/** True when a heading node is an ATX heading (`# …`). */
function isAtxHeading(source: string, heading: Heading): boolean {
  const start = heading.position?.start.offset ?? 0;
  const line = source.slice(lineStart(source, start), lineEnd(source, start));
  return /^#{1,6}([ \t]|$)/.test(line);
}

const STANDALONE_TAG_LINE = /^#[\w/-]+(\s+#[\w/-]+)*[ \t]*$/;

/**
 * True when the source itself declares the mindmap trigger tag — either in
 * YAML frontmatter tags or as a standalone inline `#mindmap` line. Used by
 * the view layer to distinguish an empty tagged file (initializable) from an
 * untagged document (plain diagnostics).
 */
export function hasTriggerTag(source: string): boolean {
  const fm = findFrontmatter(source);
  if (fm.kind === "found" && fm.info.hasTriggerTag) return true;
  for (const line of source.split(/\r?\n/)) {
    if (line.startsWith("# ") || line.startsWith("#\t")) break;
    if (STANDALONE_TAG_LINE.test(line) && line.includes(`#${TRIGGER_TAG}`)) return true;
  }
  return false;
}

export function parseMindmap(source: string): ParseResult {
  const eol = detectEol(source);
  const blocking: Diagnostic[] = [];

  // ---- Frontmatter -------------------------------------------------------
  const fm = findFrontmatter(source);
  if (fm.kind === "malformed") {
    blocking.push(
      diagnostic(
        "MALFORMED_FRONTMATTER",
        "YAML frontmatter cannot be safely interpreted.",
        1,
        {
          range: { from: fm.from, to: fm.to },
          recovery: "Repair or remove the broken frontmatter block in Markdown source.",
        },
      ),
    );
    return { ok: false, source, eol, diagnostics: blocking };
  }

  // ---- CommonMark AST ----------------------------------------------------
  const tree = fromMarkdown(source, {
    extensions: [frontmatterExtension(["yaml"])],
    mdastExtensions: [frontmatterFromMarkdown(["yaml"])],
  });

  const topLevel = tree.children;

  // ---- Trigger line (standalone inline tag before the root) --------------
  let triggerRange: SourceRange | undefined;
  for (const node of topLevel) {
    if (node.type === "yaml") continue;
    if (node.type === "heading") break;
    if (node.type === "paragraph") {
      const range = pos(node);
      const text = source.slice(range.from, range.to);
      if (STANDALONE_TAG_LINE.test(text) && text.includes(`#${TRIGGER_TAG}`)) {
        triggerRange = {
          from: lineStart(source, range.from),
          to: lineEnd(source, range.from),
        };
      }
      // Non-tag paragraphs before the heading are preserved, non-structural.
      continue;
    }
  }

  // ---- Root heading -------------------------------------------------------
  const allH1: Heading[] = [];
  const walkHeadings = (node: MdastNodes) => {
    if (node.type === "heading" && node.depth === 1) allH1.push(node);
    if ("children" in node) node.children.forEach(walkHeadings);
  };
  topLevel.forEach(walkHeadings);

  if (allH1.length > 1) {
    const second = allH1[1];
    const range = pos(second);
    blocking.push(
      diagnostic(
        "MULTIPLE_ROOTS",
        "A mind map file must contain exactly one H1 root heading.",
        lineOfOffset(source, range.from),
        {
          range,
          recovery: "Demote or remove the extra H1 in Markdown source.",
        },
      ),
    );
    return { ok: false, source, eol, diagnostics: blocking };
  }
  if (allH1.length === 0 || !isAtxHeading(source, allH1[0])) {
    blocking.push(
      diagnostic(
        "MISSING_ROOT",
        "No ATX H1 root heading found.",
        allH1.length ? lineOfOffset(source, pos(allH1[0]).from) : 1,
        {
          recovery: "Initialize the mind map or add an H1 in Markdown source.",
        },
      ),
    );
    return { ok: false, source, eol, diagnostics: blocking };
  }
  const rootHeading = allH1[0];
  const rootHeadingRange = pos(rootHeading);

  // ---- Structural top-level lists ----------------------------------------
  const headingIndex = topLevel.indexOf(rootHeading);
  const afterHeading = topLevel.slice(headingIndex + 1);
  const unorderedLists = afterHeading.filter(
    (node): node is List => node.type === "list" && !node.ordered,
  );

  if (unorderedLists.length > 1) {
    const second = unorderedLists[1];
    const range = pos(second);
    blocking.push(
      diagnostic(
        "MULTIPLE_TREES",
        "More than one structural top-level unordered list.",
        lineOfOffset(source, range.from),
        {
          range,
          recovery: "Merge the lists or move the second list into the tree in Markdown source.",
        },
      ),
    );
    return { ok: false, source, eol, diagnostics: blocking };
  }

  // ---- Root node ----------------------------------------------------------
  const rootLineStart = lineStart(source, rootHeadingRange.from);
  const rootLineEnd = lineEnd(source, rootHeadingRange.from);
  const rootLine = source.slice(rootLineStart, rootLineEnd);
  const atxPrefix = /^#{1,6}[ \t]*/.exec(rootLine);
  const rootLabelFrom = rootLineStart + (atxPrefix ? atxPrefix[0].length : 1);
  let rootLabelRaw = rootLine.slice(rootLabelFrom - rootLineStart);
  rootLabelRaw = rootLabelRaw.replace(/[ \t]+#+[ \t]*$/, "").trimEnd();

  const root: MindmapNode = {
    ephemeralKey: "",
    depth: 0,
    indent: "",
    labelRaw: rootLabelRaw,
    labelRange: { from: rootLabelFrom, to: rootLabelFrom + rootLabelRaw.length },
    itemRange: { from: rootLineStart, to: rootLineEnd },
    subtreeRange: { from: rootLineStart, to: rootLineEnd },
    bodyRanges: [],
    children: [],
  };

  // ---- Tree conversion ----------------------------------------------------
  const diagnostics: Diagnostic[] = [];
  let treeRange: SourceRange;
  if (unorderedLists.length === 1) {
    const list = unorderedLists[0];
    treeRange = pos(list);
    root.children = convertList(source, list, 1, blocking, diagnostics);
  } else {
    treeRange = { from: rootLineEnd, to: rootLineEnd };
    diagnostics.push(
      diagnostic(
        "MISSING_TREE",
        "The root has no branch list yet.",
        lineOfOffset(source, rootLineEnd),
        { blocking: false, recovery: "Initialize the first branch." },
      ),
    );
  }

  if (blocking.length > 0) {
    return { ok: false, source, eol, diagnostics: blocking };
  }

  // ---- Root body and appendix ranges (rendered in Outline, source-edited) -
  const rootBodyRanges: SourceRange[] = [];
  const appendixRanges: SourceRange[] = [];
  let seenTree = false;
  for (const node of afterHeading) {
    if (node.type === "list" && !node.ordered) {
      seenTree = true;
      continue;
    }
    const range = pos(node);
    if (range.to > range.from) {
      (seenTree ? appendixRanges : rootBodyRanges).push(range);
    }
  }

  const document: MindmapDocument = {
    source,
    eol,
    frontmatterRange: fm.kind === "found" ? fm.info.range : undefined,
    triggerRange,
    root,
    treeRange,
    diagnostics,
    rootBodyRanges,
    appendixRanges,
  };
  assignEphemeralKeys(root);
  return { ok: true, document };
}

// ---------------------------------------------------------------------------
// List → node conversion
// ---------------------------------------------------------------------------

function trimTrailingSpaces(source: string, from: number, to: number): number {
  let end = to;
  while (end > from && (source[end - 1] === " " || source[end - 1] === "\t")) end--;
  return end;
}

function convertList(
  source: string,
  list: List,
  depth: number,
  blocking: Diagnostic[],
  _diagnostics: Diagnostic[],
): MindmapNode[] {
  // Sibling marker columns must be consistent inside one list block;
  // differing columns are ambiguous for insert/move style inference
  // (markdown-contract §5 INVALID_INDENTATION, §11.1 "skipped indentation").
  const columns = new Set(
    list.children.map(
      (item) => item.position?.start.column ?? 0,
    ),
  );
  if (columns.size > 1) {
    const first = list.children[0];
    const range = pos(first);
    blocking.push(
      diagnostic(
        "INVALID_INDENTATION",
        "List items at inconsistent indentation cannot be assigned a stable parent.",
        lineOfOffset(source, range.from),
        {
          range,
          recovery: "Align sibling list markers at one indentation in Markdown source.",
        },
      ),
    );
    return [];
  }

  // Task syntax is rejected once per list block; without the GFM extension
  // mdast leaves `[ ]` as plain paragraph text, so detection is label-based.
  for (const item of list.children) {
    const st = item.position?.start.offset ?? 0;
    const ls = lineStart(source, st);
    const le = lineEnd(source, st);
    const label = source
      .slice(ls, le)
      .replace(/^([ \t]*)([-*+])([ \t]+|$)/, "")
      .trim();
    if (/^\[[ xX]\]([ \t]|$)/.test(label) || item.checked !== null) {
      blocking.push(
        diagnostic(
          "UNSUPPORTED_TASK_LIST",
          "Task lists are structurally ambiguous as child nodes.",
          lineOfOffset(source, st),
          {
            range: { from: ls, to: le },
            recovery:
              "Convert tasks to plain text or ordinary child nodes in Markdown source.",
          },
        ),
      );
      break;
    }
  }

  return list.children.map((item) => convertItem(source, item, depth, blocking, _diagnostics));
}

function convertItem(
  source: string,
  item: ListItem,
  depth: number,
  blocking: Diagnostic[],
  diagnostics: Diagnostic[],
): MindmapNode {
  const itemRange = pos(item);
  const start = itemRange.from;
  const marker = source[start] === "-" || source[start] === "*" || source[start] === "+"
    ? (source[start])
    : undefined;

  const firstLineEnd = lineEnd(source, start);
  const line = source.slice(lineStart(source, start), firstLineEnd);
  const markerMatch = /^([ \t]*)([-*+])([ \t]+|$)/.exec(line);

  const indent = markerMatch ? markerMatch[1] : "";
  const afterMarker = markerMatch
    ? lineStart(source, start) + markerMatch[0].length
    : start + 1;

  // Label: source text on the marker's first physical line.
  const labelTo = trimTrailingSpaces(source, afterMarker, firstLineEnd);
  const labelRaw = source.slice(afterMarker, labelTo);

  // Body and children.
  const bodyRanges: SourceRange[] = [];
  const listChildren: List[] = [];
  const first = item.children[0];
  for (const child of item.children) {
    if (child.type === "list") {
      listChildren.push(child);
      continue;
    }
    const range = pos(child);
    if (child === first && child.type === "paragraph") {
      // Label is the paragraph's first physical line; the rest is body.
      const restFrom = firstLineEnd + eolAt(source, firstLineEnd);
      if (range.to > restFrom) {
        bodyRanges.push({ from: restFrom, to: range.to });
      }
      continue;
    }
    if (range.to > range.from) bodyRanges.push(range);
  }

  if (listChildren.length > 1) {
    const range = pos(listChildren[1]);
    blocking.push(
      diagnostic(
        "MULTIPLE_CHILD_LISTS",
        "A node owns multiple child-list blocks; subtree move semantics would be ambiguous.",
        lineOfOffset(source, range.from),
        {
          range,
          recovery: "Merge the child lists in Markdown source.",
        },
      ),
    );
  }

  const children =
    listChildren.length >= 1
      ? convertList(source, listChildren[0], depth + 1, blocking, diagnostics)
      : [];

  return {
    ephemeralKey: "",
    depth,
    marker,
    indent,
    labelRaw,
    labelRange: { from: afterMarker, to: labelTo },
    itemRange: {
      from: lineStart(source, start),
      to: Math.max(itemRange.to, labelTo),
    },
    subtreeRange: {
      from: lineStart(source, start),
      to: Math.max(itemRange.to, labelTo),
    },
    bodyRanges,
    children,
  };
}
