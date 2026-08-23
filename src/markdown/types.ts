/**
 * Source-positioned Markdown model. Normative source:
 * docs/specs/markdown-contract.md §4–§6.
 *
 * All offsets are UTF-16 string offsets into `document.source`, because
 * JavaScript string slicing and DOM selection operate on UTF-16 code units.
 * Tests must include surrogate pairs and combining characters.
 */

export type SourceRange = { from: number; to: number };

/** Structural diagnostic codes. The set is stable: fixtures assert on these literals. */
export type DiagnosticCode =
  | "MISSING_ROOT"
  | "MULTIPLE_ROOTS"
  | "MISSING_TREE"
  | "MULTIPLE_TREES"
  | "MULTIPLE_CHILD_LISTS"
  | "UNSUPPORTED_TASK_LIST"
  | "INVALID_INDENTATION"
  | "MALFORMED_FRONTMATTER"
  | "ROOT_OPERATION"
  | "CYCLE_OPERATION"
  | "STALE_DOCUMENT"
  | "TRANSACTION_INVALID";

/** Stable diagnostic code set. Fixture expectations must draw from this list. */
export const ALL_DIAGNOSTIC_CODES: readonly DiagnosticCode[] = [
  "MISSING_ROOT",
  "MULTIPLE_ROOTS",
  "MISSING_TREE",
  "MULTIPLE_TREES",
  "MULTIPLE_CHILD_LISTS",
  "UNSUPPORTED_TASK_LIST",
  "INVALID_INDENTATION",
  "MALFORMED_FRONTMATTER",
  "ROOT_OPERATION",
  "CYCLE_OPERATION",
  "STALE_DOCUMENT",
  "TRANSACTION_INVALID",
] as const;

/** Codes that block every structural write while present. */
export const BLOCKING_DIAGNOSTIC_CODES: ReadonlySet<DiagnosticCode> = new Set([
  "MISSING_ROOT",
  "MULTIPLE_ROOTS",
  "MULTIPLE_TREES",
  "MULTIPLE_CHILD_LISTS",
  "UNSUPPORTED_TASK_LIST",
  "INVALID_INDENTATION",
  "MALFORMED_FRONTMATTER",
  "TRANSACTION_INVALID",
]);

export interface Diagnostic {
  code: DiagnosticCode;
  /** Blocking diagnostics prevent every structural write. */
  blocking: boolean;
  /** Plain-language explanation naming the condition. Never a stack trace. */
  message: string;
  /** Suggested recovery action surfaced in the diagnostic view. */
  recovery?: string;
  /** 1-based line of the first blocking condition; 0 when unknown. */
  line: number;
  range?: SourceRange;
}

export type ListMarker = "-" | "*" | "+";

export interface MindmapNode {
  /**
   * Best-effort identity for selection/fold persistence across reparses.
   * Built from local structural evidence (ancestor labels, sibling ordinal,
   * source context). Never written to Markdown, never treated as durable.
   */
  ephemeralKey: string;
  /** Root heading node has depth 0; list items start at 1. */
  depth: number;
  /** Undefined for the root heading node. */
  marker?: ListMarker;
  /** Exact indentation prefix before the marker (empty for the root). */
  indent: string;
  /** Raw label source (after marker, before trailing spaces/EOL). */
  labelRaw: string;
  labelRange: SourceRange;
  /** Range covering this whole list item (label line + body + child list). */
  itemRange: SourceRange;
  /** Range covering item plus all descendants. */
  subtreeRange: SourceRange;
  /** Direct non-list body blocks inside the item, in source order. */
  bodyRanges: SourceRange[];
  children: MindmapNode[];
}

export interface MindmapDocument {
  source: string;
  eol: "\n" | "\r\n";
  frontmatterRange?: SourceRange;
  /** Range of the standalone inline trigger tag, when present. */
  triggerRange?: SourceRange;
  root: MindmapNode;
  treeRange: SourceRange;
  /**
   * Non-blocking diagnostics (e.g. MISSING_TREE on an otherwise empty state).
   * Blocking diagnostics are reported through ParseResult.ok === false.
   */
  diagnostics: Diagnostic[];
  /**
   * Root body blocks between H1 and the tree. Preserved; rendered only in
   * Outline; edited only through Markdown source.
   */
  rootBodyRanges?: SourceRange[];
  /** Non-structural blocks after the tree. Same rules as root body. */
  appendixRanges?: SourceRange[];
}

export type ParseResult =
  | { ok: true; document: MindmapDocument }
  | { ok: false; source: string; eol: "\n" | "\r\n"; diagnostics: Diagnostic[] };

/** A single minimal source edit. */
export interface SourceEdit {
  range: SourceRange;
  replacement: string;
  /**
   * Marks edits whose after-range should host the restored selection: the
   * reparsed node overlapping this edit becomes the post-command selection
   * (inserts, renames, moves — node keys are content-derived and change).
   */
  selectsNode?: boolean;
}

/**
 * An ordered set of non-overlapping edits applied from highest offset to
 * lowest, plus the exact source before and after. Exact strings make undo
 * byte-perfect by construction.
 */
export interface SourceTransaction {
  edits: SourceEdit[];
  preconditionHash: string;
  before: string;
  after: string;
}

export interface TransactionResult {
  source: string;
  document: MindmapDocument;
  changedRangesBefore: SourceRange[];
  changedRangesAfter: SourceRange[];
  selectionKey?: string;
  inverse: SourceTransaction;
}

export type CommandResult =
  | { ok: true; transaction: TransactionResult }
  | { ok: false; source: string; diagnostic: Diagnostic };
