/**
 * Source-range transactions. Normative source: markdown-contract §6.
 *
 * Universal algorithm (§6.1): resolve and validate against the parse
 * revision, produce a minimal non-overlapping edit set applied from highest
 * offset to lowest, reparse the complete output, compare the resulting tree
 * with the intended structural result, verify byte preservation outside
 * declared ranges, and return the exact inverse only if every check passes.
 * On any failure the original source is returned unchanged.
 */
import type {
  CommandResult,
  Diagnostic,
  MindmapDocument,
  MindmapNode,
  SourceEdit,
  SourceRange,
  SourceTransaction,
  TransactionResult,
} from "./types";
import { parseMindmap } from "./parse";
import { findNodeByKey, flattenTree } from "@/model/ephemeral-key";
import { LABEL_NEWLINE_PATTERN } from "@/shared/constants";
import { eolAt, lineEnd, lineStart } from "@/shared/text";
import type { TreeCommand } from "@/model/commands";
import {
  attachNode,
  detachNode,
  findParent,
  isDescendant,
  toShape,
  shapesEqual,
} from "./tree-ops";

// ---------------------------------------------------------------------------
// Edit plumbing
// ---------------------------------------------------------------------------

/**
 * Edits apply from highest offset to lowest; at equal start offsets the
 * wider range applies first so a removal precedes an insertion at the same
 * boundary.
 */
/**
 * Edits apply from highest offset to lowest; at equal start offsets the
 * wider range applies first so a removal precedes an insertion at the same
 * boundary, and an inverse undoing that insertion precedes re-inserting the
 * removed bytes. Both directions stay consistent under this rule.
 */
function sortEditsDescending(edits: SourceEdit[]): SourceEdit[] {
  return [...edits].sort(
    (a, b) => b.range.from - a.range.from || b.range.to - a.range.to,
  );
}

export function applySourceEdits(source: string, edits: SourceEdit[]): string {
  let out = source;
  for (const edit of sortEditsDescending(edits)) {
    out = out.slice(0, edit.range.from) + edit.replacement + out.slice(edit.range.to);
  }
  return out;
}

function applyEdits(source: string, edits: SourceEdit[]): {
  output: string;
  afterRanges: SourceRange[];
} {
  // Ranges in ORIGINAL coordinates are only valid at each edit's own
  // application time; lower-offset insertions shift later content. Compute
  // final-coordinate after-ranges with the accumulated shift of all
  // lower-offset edits (ascending order).
  const shifts: number[] = [];
  let shift = 0;
  for (const edit of edits) {
    shifts.push(shift);
    shift += edit.replacement.length - (edit.range.to - edit.range.from);
  }
  const output = applySourceEdits(source, edits);
  const afterRanges = edits.map((edit, i) => ({
    from: edit.range.from + shifts[i],
    to: edit.range.from + shifts[i] + edit.replacement.length,
  }));
  return { output, afterRanges };
}

/**
 * Preservation oracle (markdown-contract §8): the complements of the declared
 * changed ranges must concatenate to identical byte sequences.
 */
export function verifyPreservation(
  before: string,
  after: string,
  beforeRanges: SourceRange[],
  afterRanges: SourceRange[],
): boolean {
  const complement = (src: string, ranges: SourceRange[]): string | null => {
    const sorted = [...ranges].sort((a, b) => a.from - b.from);
    let cursor = 0;
    let out = "";
    for (const r of sorted) {
      if (r.from < cursor) return null; // overlap
      out += src.slice(cursor, r.from);
      cursor = r.to;
    }
    return out + src.slice(cursor);
  };
  const a = complement(before, beforeRanges);
  const b = complement(after, afterRanges);
  return a !== null && b !== null && a === b;
}

function hashSource(source: string): string {
  let h = 5381;
  for (let i = 0; i < source.length; i++) {
    h = (Math.imul(h, 33) ^ source.charCodeAt(i)) >>> 0;
  }
  return h.toString(36);
}

function rejection(
  source: string,
  code: Diagnostic["code"],
  message: string,
): CommandResult {
  return {
    ok: false,
    source,
    diagnostic: { code, message, blocking: code === "TRANSACTION_INVALID", line: 0 },
  };
}

// ---------------------------------------------------------------------------
// Structural line geometry
// ---------------------------------------------------------------------------

function nodeLineFrom(source: string, node: MindmapNode): number {
  return lineStart(source, node.itemRange.from);
}

/**
 * Start boundary for removing a subtree. When the node is the last line at
 * EOF without a trailing newline, the preceding EOL is consumed instead so
 * the document retains its no-final-newline choice (§6.4, §8).
 */
function nodeRemovalFrom(source: string, node: MindmapNode): number {
  const from = nodeLineFrom(source, node);
  const to = nodeRemovalTo(source, node);
  // A first empty child is inserted behind a protective blank line so
  // CommonMark cannot read its marker as a setext underline. Empty labels are
  // transient only, so removing that node must also remove this separator and
  // restore the exact source from before insertion.
  if (node.labelRaw === "" && from > 0) {
    const previousLineFrom = lineStart(source, from - 1);
    const previousLineTo = lineEnd(source, previousLineFrom);
    if (source.slice(previousLineFrom, previousLineTo).trim() === "") {
      return previousLineFrom;
    }
  }
  if (
    to === source.length &&
    eolAt(source, node.subtreeRange.to) === 0 &&
    from > 0 &&
    source[from - 1] === "\n"
  ) {
    return source[from - 2] === "\r" ? from - 2 : from - 1;
  }
  return from;
}

/**
 * End boundary for removing a subtree: the node's own EOL plus at most one
 * adjacent blank line (markdown-contract §6.4).
 */
function nodeRemovalTo(source: string, node: MindmapNode): number {
  let i = node.subtreeRange.to;
  const eol = eolAt(source, i);
  if (eol === 0) return source.length; // EOF without trailing newline
  i += eol;
  const blankEnd = lineEnd(source, i);
  const isBlank = source.slice(i, blankEnd).trim() === "";
  if (isBlank) {
    const nextEol = eolAt(source, blankEnd);
    if (nextEol > 0) return blankEnd + nextEol;
  }
  return i;
}

/** Line-start offset immediately after a subtree's last content line. */
function insertionOffsetAfter(source: string, node: MindmapNode): number {
  const eol = eolAt(source, node.subtreeRange.to);
  if (eol === 0) return source.length;
  return node.subtreeRange.to + eol;
}

/** Column where the node's label starts (indent + marker + spacing width). */
function contentColumn(source: string, node: MindmapNode): number {
  return node.labelRange.from - lineStart(source, node.itemRange.from);
}

/**
 * Indentation for a node's first child. Replace the parent's marker with one
 * space while preserving its exact leading whitespace and marker spacing.
 * This keeps tab-indented CommonMark aligned to the parent's content column;
 * counting raw UTF-16 offsets and emitting that many spaces would not.
 */
function firstChildIndent(source: string, node: MindmapNode): string {
  const from = lineStart(source, node.itemRange.from);
  const prefix = source.slice(from, node.labelRange.from);
  const markerAt = node.indent.length;
  if (prefix[markerAt] !== node.marker) return " ".repeat(contentColumn(source, node));
  return prefix.slice(0, markerAt) + " " + prefix.slice(markerAt + 1);
}

/**
 * Builds an insertion edit for one or more whole lines at line-start offset
 * `at`. At an EOF whose last line lacks a newline the canonical node
 * requires one (markdown-contract §8): introduce the separator and terminate
 * the inserted block. Otherwise the inserted block carries its own trailing
 * EOL.
 */
function lineInsertion(
  source: string,
  at: number,
  lines: string,
  eol: string,
): SourceEdit {
  const atEofWithoutNewline = at >= source.length && (at === 0 || source[at - 1] !== "\n");
  const replacement = atEofWithoutNewline ? eol + lines + eol : lines + eol;
  return { range: { from: at, to: at }, replacement };
}

/** Shifts leading whitespace by `delta` on every non-blank line, per §6.5. */
function reindentSlice(slice: string, eol: string, delta: number): string {
  if (delta === 0) return slice;
  const sep = eol === "\r\n" ? "\r\n" : "\n";
  return slice
    .split(sep)
    .map((line) => {
      if (line.trim() === "") return line;
      const ws = /^[ \t]*/.exec(line)![0];
      if (ws.includes("\t")) return line; // tabs are never space-shifted
      const newLen = Math.max(0, ws.length + delta);
      return " ".repeat(newLen) + line.slice(ws.length);
    })
    .join(sep);
}

// ---------------------------------------------------------------------------
// Intent tree helpers (key-aware clones)
// ---------------------------------------------------------------------------

function cloneTree(root: MindmapNode): MindmapNode {
  return { ...root, children: root.children.map(cloneTree) };
}

function syntheticNode(labelRaw: string): MindmapNode {
  return {
    ephemeralKey: "synthetic-insert",
    depth: 0,
    indent: "",
    labelRaw,
    labelRange: { from: 0, to: 0 },
    itemRange: { from: 0, to: 0 },
    subtreeRange: { from: 0, to: 0 },
    bodyRanges: [],
    children: [],
  };
}

function intendedRename(root: MindmapNode, key: string, label: string): MindmapNode | undefined {
  const tree = cloneTree(root);
  const node = findNodeByKey(tree, key);
  if (!node) return undefined;
  node.labelRaw = label;
  return tree;
}

function intendedInsertSibling(
  root: MindmapNode,
  key: string,
  position: "before" | "after",
  label: string,
): MindmapNode | undefined {
  const tree = cloneTree(root);
  const parent = findParent(tree, key);
  if (!parent) return undefined;
  const index = parent.children.findIndex((c) => c.ephemeralKey === key);
  if (index === -1) return undefined;
  parent.children.splice(position === "before" ? index : index + 1, 0, syntheticNode(label));
  return tree;
}

function intendedAppendChild(
  root: MindmapNode,
  key: string,
  label: string,
): MindmapNode | undefined {
  const tree = cloneTree(root);
  const node = findNodeByKey(tree, key);
  if (!node) return undefined;
  node.children.push(syntheticNode(label));
  return tree;
}

function intendedDelete(root: MindmapNode, key: string): MindmapNode | undefined {
  const tree = cloneTree(root);
  const parent = findParent(tree, key);
  if (!parent) return undefined;
  parent.children = parent.children.filter((c) => c.ephemeralKey !== key);
  return tree;
}

// ---------------------------------------------------------------------------
// Finalize: apply, reparse, verify
// ---------------------------------------------------------------------------

function finalize(
  source: string,
  document: MindmapDocument,
  edits: SourceEdit[],
  intended: MindmapNode,
  selectionKey?: string,
): CommandResult {
  if (edits.length === 0) {
    return rejection(source, "TRANSACTION_INVALID", "The command produced no source changes.");
  }

  // Canonical ascending order: afterRanges and inverse edits map 1:1 to it.
  const ordered = [...edits].sort(
    (a, b) => a.range.from - b.range.from || a.range.to - b.range.to,
  );
  const sortedRanges = ordered.map((e) => e.range);
  for (let i = 1; i < sortedRanges.length; i++) {
    if (sortedRanges[i].from < sortedRanges[i - 1].to) {
      return rejection(
        source,
        "TRANSACTION_INVALID",
        "The command produced overlapping source edits.",
      );
    }
  }

  const { output, afterRanges } = applyEdits(source, ordered);
  const reparsed = parseMindmap(output);
  if (!reparsed.ok) {
    return rejection(
      source,
      "TRANSACTION_INVALID",
      "The edited document no longer parses as a mind map.",
    );
  }
  if (!shapesEqual(toShape(reparsed.document.root), toShape(intended))) {
    return rejection(
      source,
      "TRANSACTION_INVALID",
      "The edited document does not match the intended tree.",
    );
  }
  if (!verifyPreservation(source, output, sortedRanges, afterRanges)) {
    return rejection(
      source,
      "TRANSACTION_INVALID",
      "Bytes outside the declared edit ranges changed.",
    );
  }
  if (!bodiesPreserved(document.root, reparsed.document.root)) {
    return rejection(source, "TRANSACTION_INVALID", "A node lost body content.");
  }

  // Content-derived keys change when a node is inserted, renamed, or moved;
  // prefer the reparsed node hosting a flagged edit's after-range.
  let resolvedSelection = selectionKey;
  const flagged = ordered.findIndex((edit) => edit.selectsNode);
  if (flagged >= 0) {
    const range = afterRanges[flagged];
    const host = flattenTree(reparsed.document.root).find(
      (n) => n.itemRange.from >= range.from && n.itemRange.from < range.to,
    );
    resolvedSelection = host?.ephemeralKey ?? selectionKey;
  }

  const inverse: SourceTransaction = {
    edits: ordered.map((edit, i) => ({
      range: afterRanges[i],
      replacement: source.slice(edit.range.from, edit.range.to),
    })),
    preconditionHash: hashSource(output),
    before: output,
    after: source,
  };

  const result: TransactionResult = {
    source: output,
    document: reparsed.document,
    changedRangesBefore: sortedRanges,
    changedRangesAfter: afterRanges,
    selectionKey: resolvedSelection,
    inverse,
  };
  return { ok: true, transaction: result };
}

function bodiesPreserved(beforeRoot: MindmapNode, afterRoot: MindmapNode): boolean {
  const countBodies = (node: MindmapNode): number =>
    node.bodyRanges.length + node.children.reduce((sum, c) => sum + countBodies(c), 0);
  return countBodies(beforeRoot) === countBodies(afterRoot);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function applyTreeCommand(
  source: string,
  document: MindmapDocument,
  command: TreeCommand,
): CommandResult {
  if (document.source !== source) {
    return rejection(
      source,
      "STALE_DOCUMENT",
      "The document was parsed from a different source revision; reparse and retry.",
    );
  }
  const node = findNodeByKey(document.root, command.nodeKey);
  if (!node) {
    return rejection(
      source,
      "STALE_DOCUMENT",
      "The edited node no longer exists in the current parse.",
    );
  }

  switch (command.type) {
    case "rename":
      return applyRename(source, document, node, command);
    case "insertSibling":
      return applyInsertSibling(source, document, node, command);
    case "insertChild":
      return applyInsertChild(source, document, node, command);
    case "delete":
      return applyDelete(source, document, node);
    case "indent":
      return applyIndent(source, document, node);
    case "outdent":
      return applyOutdent(source, document, node);
    case "move":
      return applyMove(source, document, node, command);
  }
}

// ---------------------------------------------------------------------------
// rename (§6.2)
// ---------------------------------------------------------------------------

function applyRename(
  source: string,
  document: MindmapDocument,
  node: MindmapNode,
  command: Extract<TreeCommand, { type: "rename" }>,
): CommandResult {
  if (LABEL_NEWLINE_PATTERN.test(command.labelRaw)) {
    return rejection(source, "TRANSACTION_INVALID", "Labels cannot contain line breaks in v1.");
  }
  if (command.labelRaw === node.labelRaw) {
    return rejection(source, "TRANSACTION_INVALID", "The label is unchanged.");
  }
  if (command.labelRaw.trim() === "" && node.depth > 0) {
    return rejection(
      source,
      "TRANSACTION_INVALID",
      "A label cannot be emptied; delete the node instead.",
    );
  }

  const intended = intendedRename(document.root, node.ephemeralKey, command.labelRaw);
  if (!intended) return rejection(source, "STALE_DOCUMENT", "Node not found.");

  return finalize(
    source,
    document,
    [{ range: node.labelRange, replacement: command.labelRaw, selectsNode: true }],
    intended,
    node.ephemeralKey,
  );
}

// ---------------------------------------------------------------------------
// insert (§6.3)
// ---------------------------------------------------------------------------

function checkInsertLabel(source: string, labelRaw: string): CommandResult | undefined {
  if (LABEL_NEWLINE_PATTERN.test(labelRaw)) {
    return rejection(source, "TRANSACTION_INVALID", "Labels cannot contain line breaks in v1.");
  }
  return undefined;
}

function applyInsertSibling(
  source: string,
  document: MindmapDocument,
  node: MindmapNode,
  command: Extract<TreeCommand, { type: "insertSibling" }>,
): CommandResult {
  const labelError = checkInsertLabel(source, command.labelRaw);
  if (labelError) return labelError;
  if (node.depth === 0) {
    return rejection(
      source,
      "ROOT_OPERATION",
      "The root cannot have siblings; add a child instead.",
    );
  }

  const line = `${node.indent}${node.marker ?? "-"} ${command.labelRaw}`;
  const at =
    command.position === "before"
      ? nodeLineFrom(source, node)
      : insertionOffsetAfter(source, node);
  const edit: SourceEdit = { ...lineInsertion(source, at, line, document.eol), selectsNode: true };

  const intended = intendedInsertSibling(
    document.root,
    node.ephemeralKey,
    command.position,
    command.labelRaw,
  );
  if (!intended) return rejection(source, "STALE_DOCUMENT", "Node not found.");

  return finalize(source, document, [edit], intended, node.ephemeralKey);
}

function applyInsertChild(
  source: string,
  document: MindmapDocument,
  node: MindmapNode,
  command: Extract<TreeCommand, { type: "insertChild" }>,
): CommandResult {
  const labelError = checkInsertLabel(source, command.labelRaw);
  if (labelError) return labelError;

  const eol = document.eol;
  let line: string;
  let at: number;

  if (node.children.length > 0) {
    const lastChild = node.children[node.children.length - 1];
    line = `${lastChild.indent}${lastChild.marker ?? "-"} ${command.labelRaw}`;
    at = insertionOffsetAfter(source, lastChild);
  } else if (node.depth === 0) {
    // First top-level branch: after any root body, with a blank line.
    line = `- ${command.labelRaw}`;
    const bodyEnd =
      document.rootBodyRanges && document.rootBodyRanges.length > 0
        ? document.rootBodyRanges[document.rootBodyRanges.length - 1].to
        : lineEnd(source, node.itemRange.from);
    at = bodyEnd + eolAt(source, bodyEnd);
    const intended = intendedAppendChild(document.root, node.ephemeralKey, command.labelRaw);
    if (!intended) return rejection(source, "STALE_DOCUMENT", "Node not found.");
    return finalize(
      source,
      document,
      [
        {
          ...lineInsertion(source, at, eol + line, eol),
          selectsNode: true,
        },
      ],
      intended,
      node.ephemeralKey,
    );
  } else {
    const indent = firstChildIndent(source, node);
    line = `${indent}${node.marker ?? "-"} ${command.labelRaw}`;
    at = insertionOffsetAfter(source, node);
  }

  // An empty item cannot interrupt the parent's label paragraph
  // (CommonMark): "  - " directly after "- Parent" re-parses as a setext
  // underline. Separate a first empty child with a blank line so the
  // child list starts cleanly.
  const firstEmptyChild =
    command.labelRaw === "" && node.children.length === 0 && node.depth > 0;
  const lines = firstEmptyChild ? eol + line : line;

  const edit: SourceEdit = { ...lineInsertion(source, at, lines, eol), selectsNode: true };
  const intended = intendedAppendChild(document.root, node.ephemeralKey, command.labelRaw);
  if (!intended) return rejection(source, "STALE_DOCUMENT", "Node not found.");
  return finalize(source, document, [edit], intended, node.ephemeralKey);
}

// ---------------------------------------------------------------------------
// delete (§6.4)
// ---------------------------------------------------------------------------

function applyDelete(
  source: string,
  document: MindmapDocument,
  node: MindmapNode,
): CommandResult {
  if (node.depth === 0) {
    return rejection(source, "ROOT_OPERATION", "The root cannot be deleted.");
  }
  const intended = intendedDelete(document.root, node.ephemeralKey);
  if (!intended) return rejection(source, "STALE_DOCUMENT", "Node not found.");
  // The deleted node's key is gone; later siblings renumber. Select the
  // parent, whose key is unaffected by the removal.
  const parent = findParent(document.root, node.ephemeralKey);

  return finalize(
    source,
    document,
    [
      {
        range: { from: nodeRemovalFrom(source, node), to: nodeRemovalTo(source, node) },
        replacement: "",
      },
    ],
    intended,
    parent?.ephemeralKey,
  );
}

// ---------------------------------------------------------------------------
// indent / outdent (§6.5 move equivalents)
// ---------------------------------------------------------------------------

function applyIndent(
  source: string,
  document: MindmapDocument,
  node: MindmapNode,
): CommandResult {
  if (node.depth === 0) {
    return rejection(source, "ROOT_OPERATION", "The root cannot be indented.");
  }
  const parent = findParent(document.root, node.ephemeralKey);
  if (!parent) return rejection(source, "STALE_DOCUMENT", "Parent not found.");
  const index = parent.children.findIndex((c) => c.ephemeralKey === node.ephemeralKey);
  const previous = index > 0 ? parent.children[index - 1] : undefined;
  if (!previous) {
    return rejection(
      source,
      "ROOT_OPERATION",
      "The first branch cannot be indented without a previous sibling.",
    );
  }
  return applyMove(source, document, node, {
    type: "move",
    nodeKey: node.ephemeralKey,
    targetKey: previous.ephemeralKey,
    zone: "child",
  });
}

function applyOutdent(
  source: string,
  document: MindmapDocument,
  node: MindmapNode,
): CommandResult {
  if (node.depth === 0) {
    return rejection(source, "ROOT_OPERATION", "The root cannot be outdented.");
  }
  const parent = findParent(document.root, node.ephemeralKey);
  if (!parent) return rejection(source, "STALE_DOCUMENT", "Parent not found.");
  if (parent.depth === 0) {
    return rejection(
      source,
      "ROOT_OPERATION",
      "A top-level branch cannot be outdented above the root.",
    );
  }
  return applyMove(source, document, node, {
    type: "move",
    nodeKey: node.ephemeralKey,
    targetKey: parent.ephemeralKey,
    zone: "after",
  });
}

// ---------------------------------------------------------------------------
// move (§6.5)
// ---------------------------------------------------------------------------

function applyMove(
  source: string,
  document: MindmapDocument,
  node: MindmapNode,
  command: Extract<TreeCommand, { type: "move" }>,
): CommandResult {
  if (node.depth === 0) {
    return rejection(source, "ROOT_OPERATION", "The root cannot be moved.");
  }
  if (command.targetKey === node.ephemeralKey) {
    return rejection(source, "CYCLE_OPERATION", "A node cannot be moved onto itself.");
  }
  const target = findNodeByKey(document.root, command.targetKey);
  if (!target) {
    return rejection(source, "STALE_DOCUMENT", "The move target no longer exists.");
  }
  if (isDescendant(node, target)) {
    return rejection(
      source,
      "CYCLE_OPERATION",
      "A node cannot be moved into its own subtree.",
    );
  }
  if (target.depth === 0 && command.zone !== "child") {
    return rejection(
      source,
      "ROOT_OPERATION",
      "Nothing can be placed beside the root; use the child zone.",
    );
  }

  // Slice: from the node's first line start through its removal boundary.
  const delFrom = nodeRemovalFrom(source, node);
  const delTo = nodeRemovalTo(source, node);
  const contentFrom = nodeLineFrom(source, node);
  const slice = source.slice(contentFrom, delTo);
  // Strip the boundary EOL so the slice is whole lines without a terminator.
  const trailingEol = eolAt(source, node.subtreeRange.to);
  const sliceNoEol = trailingEol > 0 ? slice.slice(0, slice.length - trailingEol) : slice;

  // Destination line start and required base indent.
  const eol = document.eol;
  let newIndent: string;
  let at: number;
  if (command.zone === "child") {
    if (target.children.length > 0) {
      const lastChild = target.children[target.children.length - 1];
      newIndent = lastChild.indent;
      at = insertionOffsetAfter(source, lastChild);
    } else {
      newIndent = target.depth === 0 ? "" : " ".repeat(contentColumn(source, target));
      at = insertionOffsetAfter(source, target);
    }
  } else {
    newIndent = target.indent;
    at =
      command.zone === "before"
        ? nodeLineFrom(source, target)
        : insertionOffsetAfter(source, target);
  }

  const delta = newIndent.length - node.indent.length;
  const reindented = reindentSlice(sliceNoEol, eol, delta);
  const insert = lineInsertion(source, at, reindented, eol);

  const edits: SourceEdit[] = [
    { range: { from: delFrom, to: delTo }, replacement: "" },
    { ...insert, selectsNode: true },
  ];

  const detached = detachNode(document.root, node.ephemeralKey);
  if (!detached) return rejection(source, "STALE_DOCUMENT", "Node not found.");
  const intended = detached.tree;
  if (!attachNode(intended, command.targetKey, command.zone, detached.detached)) {
    return rejection(source, "STALE_DOCUMENT", "Target not found.");
  }

  return finalize(source, document, edits, intended, node.ephemeralKey);
}

export { toShape };
