/**
 * Pure tree-shape operations used to compute and verify a command's intended
 * structural result (markdown-contract §6.1 step 6). Nodes here are plain
 * shapes; identity is positional via ephemeralKey lookup in the real model.
 */
import type { MindmapNode } from "./types";

export interface TreeShape {
  label: string;
  children: TreeShape[];
}

export function toShape(node: MindmapNode): TreeShape {
  return {
    label: node.labelRaw,
    children: node.children.map(toShape),
  };
}

export function shapesEqual(a: TreeShape, b: TreeShape): boolean {
  if (a.label !== b.label) return false;
  if (a.children.length !== b.children.length) return false;
  for (let i = 0; i < a.children.length; i++) {
    if (!shapesEqual(a.children[i], b.children[i])) return false;
  }
  return true;
}

export function findParent(
  root: MindmapNode,
  key: string,
): MindmapNode | undefined {
  for (const child of root.children) {
    if (child.ephemeralKey === key) return root;
    const found = findParent(child, key);
    if (found) return found;
  }
  return undefined;
}

export function isDescendant(
  ancestor: MindmapNode,
  node: MindmapNode,
): boolean {
  for (const child of ancestor.children) {
    if (child === node) return true;
    if (isDescendant(child, node)) return true;
  }
  return false;
}

/** Detaches the node with `key` from a deep copy of the tree. */
export function detachNode(root: MindmapNode, key: string): {
  tree: MindmapNode;
  detached: MindmapNode;
} | undefined {
  const detached = findNodeDeep(root, key);
  if (!detached) return undefined;

  const clone = (node: MindmapNode): MindmapNode => ({
    ...node,
    children: node.children.map(clone),
  });

  const tree = clone(root);
  const parent = findParent(tree, key);
  if (!parent) return undefined;
  parent.children = parent.children.filter((c) => c.ephemeralKey !== key);
  return { tree, detached };
}

function findNodeDeep(root: MindmapNode, key: string): MindmapNode | undefined {
  if (root.ephemeralKey === key) return root;
  for (const child of root.children) {
    const found = findNodeDeep(child, key);
    if (found) return found;
  }
  return undefined;
}

/** Attaches `node` relative to `targetKey` in the tree, mutating it. */
export function attachNode(
  tree: MindmapNode,
  targetKey: string,
  zone: "before" | "after" | "child",
  node: MindmapNode,
): boolean {
  if (zone === "child") {
    const target = findNodeDeep(tree, targetKey);
    if (!target) return false;
    target.children.push(node);
    return true;
  }
  const parent = findParent(tree, targetKey);
  if (!parent) return false;
  const index = parent.children.findIndex((c) => c.ephemeralKey === targetKey);
  if (index === -1) return false;
  parent.children.splice(zone === "before" ? index : index + 1, 0, node);
  return true;
}
