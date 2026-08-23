/**
 * Best-effort node identity across reparses. Normative source:
 * markdown-contract §4 — built from stable local evidence, never written to
 * Markdown, never treated as durable identity.
 */
import { fnv1a } from "@/shared/text";
import type { MindmapNode } from "@/markdown/types";

/**
 * Key = hash of (ancestor label hashes, sibling ordinal, own label, depth).
 * Ordinals keep siblings distinct; content keeps keys stable across unrelated
 * edits elsewhere in the document.
 */
function buildEphemeralKey(
  ancestorLabels: string[],
  siblingOrdinal: number,
  label: string,
  depth: number,
): string {
  const path = ancestorLabels.map((l) => fnv1a(l)).join("/");
  return `${path}//${siblingOrdinal}/${fnv1a(label)}@${depth}`;
}

/** Walks the tree and assigns ephemeralKey to every node in place. */
export function assignEphemeralKeys(root: MindmapNode): void {
  const walk = (node: MindmapNode, ancestors: string[], ordinal: number) => {
    node.ephemeralKey = buildEphemeralKey(ancestors, ordinal, node.labelRaw, node.depth);
    const nextAncestors = [...ancestors, node.labelRaw];
    node.children.forEach((child, i) => walk(child, nextAncestors, i));
  };
  walk(root, [], 0);
}

/** Depth-first search for a node by ephemeralKey. */
export function findNodeByKey(
  root: MindmapNode,
  key: string | null,
): MindmapNode | undefined {
  if (!key) return undefined;
  if (root.ephemeralKey === key) return root;
  for (const child of root.children) {
    const found = findNodeByKey(child, key);
    if (found) return found;
  }
  return undefined;
}

/** Pre-order enumeration including the root. */
export function flattenTree(root: MindmapNode): MindmapNode[] {
  const out: MindmapNode[] = [];
  const walk = (node: MindmapNode) => {
    out.push(node);
    node.children.forEach(walk);
  };
  walk(root);
  return out;
}
