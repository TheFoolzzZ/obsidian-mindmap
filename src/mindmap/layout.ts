/**
 * Mind-map layout (design spec §8.3, UI spec §4.2).
 *
 * Pure geometry over the visible (fold-aware) tree: every branch grows
 * to the right of the root in source order (no left/right balancing, so
 * adding a node never relocates an existing branch); d3-hierarchy's
 * tidy tree computes the vertical arrangement; horizontal anchors
 * accumulate the spec's edge-to-edge gaps. Node boxes come from
 * deterministic text measurement — the renderer reuses the same
 * numbers. The map always auto-layouts; manual coordinates never exist.
 */
import { hierarchy, tree } from "d3-hierarchy";
import type { MindmapNode } from "@/markdown/types";
import { parseLabel } from "@/markdown/inline";
import { labelToEditor } from "@/markdown/label-breaks";

export interface Box {
  width: number;
  height: number;
}

export interface LayoutNode {
  key: string;
  depth: number;
  label: string;
  /** Box center in world coordinates; root is (0, 0). */
  x: number;
  y: number;
  box: Box;
  parentKey: string | null;
  /** First-level branch index in source order (connector color). */
  branchIndex: number;
  imageCount: number;
  childCount: number;
  folded: boolean;
}

export interface MapEdge {
  key: string;
  parentKey: string;
  from: { x: number; y: number };
  to: { x: number; y: number };
  branchIndex: number;
  depth: number;
}

export interface MapLayout {
  nodes: LayoutNode[];
  edges: MapEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

// Spec §4.3 node treatments: max widths, padding, type metrics.
const MAX_WIDTH = [280, 260, 240, 240, 240];
// §4.4: the connector stops short of the label box and resumes after it,
// so text knocks the line out. Pixel-measured against Whimsical: their
// gap is ~12-15 CSS px from the glyph edge; the label box already adds
// ~2 px of padding, so the line ends 12 px before the box edge.
export const EDGE_TEXT_GAP = 12;

const PADDING = [
  { x: 20, y: 12 },
  { x: 2, y: 4 },
  { x: 2, y: 3 },
  { x: 2, y: 3 },
  { x: 2, y: 3 },
];
const FONT = [
  { size: 24, lineHeight: 30 },
  { size: 18, lineHeight: 24 },
  { size: 16, lineHeight: 22 },
  { size: 16, lineHeight: 22 },
  { size: 16, lineHeight: 22 },
];

// §4.2 horizontal gaps, measured rule end → rule start so wide labels
// can never overlap: 72 px from the root card edge, 80 px elsewhere.
const ROOT_GAP = 72;
const COLUMN_GAP = 80;
// Compact vertical rhythm: a one-line non-root box is 32 px, plus 14 px
// of air. Wrapping nodes keep this baseline and only push immediate
// neighbors by their extra half-height — they must not inflate every row.
const ROW_GAP = 14;
const BASE_PITCH = 32 + ROW_GAP;

/** Deterministic width estimate; wide glyphs (CJK/emoji) count heavier. */
function textWidth(text: string, fontSize: number): number {
  let units = 0;
  for (const ch of text) {
    units += (ch.codePointAt(0) ?? 0) > 0x2e7f ? 1.8 : 1;
  }
  return units * fontSize * 0.58;
}

export function measureNode(node: MindmapNode): Box {
  const depth = Math.min(node.depth, 4);
  const segments = parseLabel(node.labelRaw);
  const plain = labelToEditor(
    segments
      .map((s) => (s.kind === "text" ? s.text : s.kind === "wikilink" ? (s.alias ?? s.target) : ""))
      .join(""),
  );
  const thumb = segments.some((s) => s.kind === "embed") ? 72 + 6 : 0;
  return measureTextBox(plain, FONT[depth], PADDING[depth], MAX_WIDTH[depth], thumb);
}

/**
 * Live editor box: grow with the raw caret text up to the depth max width,
 * then wrap. Explicit newlines (Shift+Enter) start a new line; width follows
 * the longest line instead of stretching to the cap.
 */
export function measureEditingBox(labelRaw: string, depth: number): Box {
  const d = Math.min(Math.max(depth, 0), 4);
  return measureTextBox(labelRaw, FONT[d], PADDING[d], MAX_WIDTH[d], 0);
}

const OUTLINE_FONT = [
  { size: 18, lineHeight: 24 },
  { size: 15, lineHeight: 22 },
  { size: 13, lineHeight: 20 },
];
const OUTLINE_PADDING = { x: 8, y: 2 };

/** Outline inline editor: hug the longest line, wrap at the row remainder. */
export function measureOutlineEditingBox(labelRaw: string, depth: number, maxWidth: number): Box {
  const d = Math.min(Math.max(depth, 0), 2);
  const cap = Math.max(48, maxWidth);
  return measureTextBox(labelRaw, OUTLINE_FONT[d], OUTLINE_PADDING, cap, 0);
}

function measureTextBox(
  text: string,
  font: { size: number; lineHeight: number },
  padding: { x: number; y: number },
  maxWidth: number,
  extraHeight: number,
): Box {
  let lines = 0;
  let longest = 0;
  for (const part of text.split("\n")) {
    const w = textWidth(part, font.size);
    longest = Math.max(longest, w);
    lines += Math.max(1, Math.ceil(w / maxWidth) || 1);
  }
  return {
    // +4 px safety so short labels (e.g. Latin caps like "MQ") never wrap:
    // the deterministic estimate runs slightly narrow for wide glyphs.
    width: Math.min(maxWidth, Math.max(24, longest)) + padding.x * 2 + 4,
    height: Math.max(1, lines) * font.lineHeight + padding.y * 2 + extraHeight,
  };
}

interface Visible {
  node: MindmapNode;
  children: Visible[];
  box: Box;
  weight: number;
  branchIndex: number;
}

export interface LayoutOptions {
  /** Draft label text for in-progress edits; measured instead of source. */
  labelOverrides?: Record<string, string>;
}

function boxFor(node: MindmapNode, overrides?: Record<string, string>): Box {
  const draft = overrides?.[node.ephemeralKey];
  return draft !== undefined ? measureEditingBox(draft, node.depth) : measureNode(node);
}

function buildVisible(
  node: MindmapNode,
  folded: Set<string>,
  branchIndex: number,
  overrides?: Record<string, string>,
): Visible {
  const children = folded.has(node.ephemeralKey)
    ? []
    : node.children.map((child, i) =>
        buildVisible(child, folded, node.depth === 0 ? i : branchIndex, overrides),
      );
  return {
    node,
    children,
    box: boxFor(node, overrides),
    weight: 1 + children.reduce((sum, c) => sum + c.weight, 0),
    branchIndex,
  };
}

export function layoutMap(root: MindmapNode, folded: Set<string>, options?: LayoutOptions): MapLayout {
  const visible = buildVisible(root, folded, 0, options?.labelOverrides);
  const nodes: LayoutNode[] = [];
  const edges: MapEdge[] = [];

  nodes.push({
    key: root.ephemeralKey,
    depth: 0,
    label: root.labelRaw,
    x: 0,
    y: 0,
    box: visible.box,
    parentKey: null,
    branchIndex: 0,
    imageCount: countImages(visible.node),
    childCount: root.children.length,
    folded: folded.has(root.ephemeralKey),
  });

  // §4.2: every branch grows to the right of the root in source order.
  const branches = visible.children;

  // Compact row pitch (32 px floor + 14 px). Wrapping labels use their
  // real height in separation, so only adjacent nodes move.
  if (branches.length > 0) {
    // Virtual zero-size root so d3 centers this side's branches around 0.
    const virtual: Visible = {
      node: root,
      children: branches,
      box: { width: 0, height: 0 },
      weight: branches.reduce((s, c) => s + c.weight, 0),
      branchIndex: branches[0].branchIndex,
    };
    // §4.2: depth-1 sibling subtrees breathe ~1.3× more than deep rows.
    // Pair distance is each node's own half-height plus ROW_GAP, so a
    // wrapping label only shifts its neighbors by the extra lines.
    const laid = tree<Visible>()
      .nodeSize([1, 1])
      .separation((a, b) => {
        const gap = (a.data.box.height + b.data.box.height) / 2 + ROW_GAP;
        return a.parent && a.parent === b.parent && a.parent.data === virtual
          ? gap * 1.3
          : gap;
      })(
      hierarchy(virtual, (d) => d.children),
    );

    // §4.2 top-level rhythm sweep. d3's contour walk only compares nodes
    // at equal depth, so a short leaf branch between two subtrees lets
    // the next subtree's deep children swing back above the leaf (the
    // "valley inversion"), and apportion shift-sharing inflates gaps
    // around leaves. Re-derive depth-1 positions directly: sibling roots
    // sit 1.3 × compact pitch apart, and the next subtree's top edge may
    // not overlap the previous subtree's bottom edge.
    const yOf = new Map<Visible, number>();
    laid.each((desc) => yOf.set(desc.data, desc.x));
    const subtreeSpan = (v: Visible): { min: number; max: number } => {
      let min = yOf.get(v)!;
      let max = min;
      const walk = (u: Visible) => {
        const y = yOf.get(u)!;
        if (y < min) min = y;
        if (y > max) max = y;
        u.children.forEach(walk);
      };
      walk(v);
      return { min, max };
    };
    const subtreeEdges = (v: Visible): { min: number; max: number } => {
      let min = Infinity;
      let max = -Infinity;
      const walk = (u: Visible) => {
        const y = yOf.get(u)!;
        const half = u.box.height / 2;
        min = Math.min(min, y - half);
        max = Math.max(max, y + half);
        u.children.forEach(walk);
      };
      walk(v);
      return { min, max };
    };
    const shiftTree = (v: Visible, dy: number) => {
      yOf.set(v, yOf.get(v)! + dy);
      v.children.forEach((c) => shiftTree(c, dy));
    };
    {
      const sibling = BASE_PITCH * 1.3;
      let floor = -Infinity;
      let prevRootY = 0;
      branches.forEach((b, i) => {
        if (i > 0) {
          let shift = prevRootY + sibling - yOf.get(b)!;
          const minShift = floor - subtreeEdges(b).min;
          if (shift < minShift) shift = minShift;
          if (shift !== 0) shiftTree(b, shift);
        }
        prevRootY = yOf.get(b)!;
        floor = subtreeEdges(b).max + ROW_GAP;
      });
     // Keep the fan vertically centered on the root.
      // Center by the whole fan span (topmost to bottommost node), not
      // by the first/last branch roots: asymmetric subtrees (e.g. a top
      // branch whose children reach above it) otherwise push the root
      // card off the visual middle, as measured in the r9 evaluation.
      let fanMin = Infinity;
      let fanMax = -Infinity;
      for (const b of branches) {
        const s = subtreeSpan(b);
        fanMin = Math.min(fanMin, s.min);
        fanMax = Math.max(fanMax, s.max);
      }
      const offset = -(fanMin + fanMax) / 2;
      if (offset !== 0) branches.forEach((b) => shiftTree(b, offset));
    }

    // Anchor X accumulates spec gaps along each root path, always rightward.
    const anchorX = new Map<Visible, number>();
    anchorX.set(virtual, 0);
    laid.each((desc) => {
      const v = desc.data;
      if (desc.parent) {
        const parentX = anchorX.get(desc.parent.data)!;
        const gap =
          desc.parent.data === virtual
            ? visible.box.width / 2 + ROOT_GAP + v.box.width / 2 // §4.2 root gap
            : desc.parent.data.box.width / 2 + COLUMN_GAP + v.box.width / 2;
        anchorX.set(v, parentX + gap);
      }
      if (v === virtual) return; // stand-in, not a real node
      nodes.push({
        key: v.node.ephemeralKey,
        depth: v.node.depth,
        label: v.node.labelRaw,
        x: anchorX.get(v) ?? 0,
        y: yOf.get(v) ?? desc.x, // swept sibling axis, already in pixels
        box: v.box,
        parentKey: desc.parent!.data.node.ephemeralKey,
        branchIndex: v.branchIndex,
        imageCount: countImages(v.node),
        childCount: v.node.children.length,
        folded: folded.has(v.node.ephemeralKey),
      });
    });

    // Whimsical-style connectors (§4.4): each edge runs at label
    // mid-height from the parent's right text edge to the child's left
    // text edge, so the label interrupts the line and the line resumes
    // after the text — one continuous, smooth strand per pair instead of
    // per-node underline segments.
    const worldY = yOf;
   const midStart = (v: Visible): { x: number; y: number } => ({
      x: anchorX.get(v)! - v.box.width / 2 - EDGE_TEXT_GAP,
      y: worldY.get(v)!,
    });
    // §4.4 root fan-out: origins spread along the card's right edge in
    // source order instead of collapsing into one midpoint, so adjacent
    // curves never braid or overlap near the root card.
    const branchPos = new Map<Visible, number>();
    branches.forEach((b, i) => branchPos.set(b, i));
    const rootHalfH = Math.max(0, visible.box.height / 2 - 4);
    for (const desc of laid.descendants()) {
      if (!desc.parent) continue;
      const v = desc.data;
      const parentV = desc.parent.data;
      let from: { x: number; y: number };
      if (parentV === virtual) {
        const n = branches.length;
        const i = branchPos.get(v) ?? 0;
        const y = n > 1 ? -rootHalfH + (2 * rootHalfH * i) / (n - 1) : 0;
        from = { x: visible.box.width / 2, y };
      } else {
      from = {
        x: anchorX.get(parentV)! + parentV.box.width / 2 + EDGE_TEXT_GAP,
        y: worldY.get(parentV)!,
      };
      }
      edges.push({
        key: v.node.ephemeralKey,
        parentKey: parentV.node.ephemeralKey,
        from,
        to: midStart(v),
        branchIndex: v.branchIndex,
        depth: v.node.depth,
      });
    }
  }

  const xs = nodes.flatMap((n) => [n.x - n.box.width / 2, n.x + n.box.width / 2]);
  const ys = nodes.flatMap((n) => [n.y - n.box.height / 2, n.y + n.box.height / 2]);
  return {
    nodes,
    edges,
    bounds: {
      minX: Math.min(...xs, 0),
      minY: Math.min(...ys, 0),
      maxX: Math.max(...xs, 0),
      maxY: Math.max(...ys, 0),
    },
  };
}

/** Cubic connector path (§4.4). `depart` (0–1) bends the source control
 * point toward the target, so root curves sweep away from the card at an
 * angle instead of running parallel before separating. Arrival stays
 * horizontal so the line always lands level at the child label. */
export function edgePath(
  from: { x: number; y: number },
  to: { x: number; y: number },
  depart = 0,
): string {
  const distance = Math.abs(to.x - from.x);
  const tangent = Math.min(84, Math.max(28, distance * 0.45));
  const sign = Math.sign(to.x - from.x) || 1;
  const c1y = from.y + (to.y - from.y) * depart;
  return `M ${from.x} ${from.y} C ${from.x + sign * tangent} ${c1y}, ${to.x - sign * tangent} ${to.y}, ${to.x} ${to.y}`;
}

// -- helpers -----------------------------------------------------------------

function countImages(node: MindmapNode): number {
  return parseLabel(node.labelRaw).filter((s) => s.kind === "embed").length;
}
