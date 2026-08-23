/**
 * Outline view model: selection, folding, and keyboard navigation over the
 * parsed tree (design spec §8.2). Pure state; the renderer owns DOM.
 *
 * Fold state is view-local (FR-007) and keyed by best-effort ephemeral
 * keys; unmatched keys after an external edit drop silently (§6.1).
 */
import type { MindmapNode } from "@/markdown/types";
import { findParent } from "@/markdown/tree-ops";

export interface OutlineState {
  selectedKey: string | null;
  folded: Set<string>;
}

export function initialOutlineState(): OutlineState {
  return { selectedKey: null, folded: new Set() };
}

export function findNodeByKey(root: MindmapNode, key: string | null): MindmapNode | undefined {
  if (!key) return undefined;
  const walk = (node: MindmapNode): MindmapNode | undefined => {
    if (node.ephemeralKey === key) return node;
    for (const child of node.children) {
      const found = walk(child);
      if (found) return found;
    }
    return undefined;
  };
  return walk(root);
}

/** Visible nodes in document order given the current fold set. */
export function visibleNodes(root: MindmapNode, folded: Set<string>): MindmapNode[] {
  const out: MindmapNode[] = [];
  const walk = (node: MindmapNode): void => {
    out.push(node);
    if (folded.has(node.ephemeralKey)) return;
    for (const child of node.children) walk(child);
  };
  walk(root);
  return out;
}

export interface Navigation {
  select(state: OutlineState, key: string): OutlineState;
  moveVertical(state: OutlineState, root: MindmapNode, delta: number): OutlineState;
  moveLeft(state: OutlineState, root: MindmapNode): OutlineState;
  moveRight(state: OutlineState, root: MindmapNode): OutlineState;
  toggleFold(state: OutlineState, key: string): OutlineState;
  foldAll(state: OutlineState, root: MindmapNode): OutlineState;
  unfoldAll(state: OutlineState): OutlineState;
}

export const navigation: Navigation = {
  select(state, key) {
    return { ...state, selectedKey: key };
  },

  moveVertical(state, root, delta) {
    const nodes = visibleNodes(root, state.folded);
    const index = nodes.findIndex((n) => n.ephemeralKey === state.selectedKey);
    const next = index < 0 ? 0 : Math.min(nodes.length - 1, Math.max(0, index + delta));
    return { ...state, selectedKey: nodes[next]?.ephemeralKey ?? null };
  },

  /** Left folds an expanded parent; otherwise selects the parent (§8.2). */
  moveLeft(state, root) {
    const node = findNodeByKey(root, state.selectedKey);
    if (!node) return state;
    if (node.children.length > 0 && !state.folded.has(node.ephemeralKey)) {
      return navigation.toggleFold(state, node.ephemeralKey);
    }
    const parent = findParent(root, state.selectedKey!);
    if (!parent) return state;
    return { ...state, selectedKey: parent.ephemeralKey };
  },

  /** Right expands a folded node; otherwise selects the first child (§8.2). */
  moveRight(state, root) {
    const node = findNodeByKey(root, state.selectedKey);
    if (!node || node.children.length === 0) return state;
    if (state.folded.has(node.ephemeralKey)) {
      return navigation.toggleFold(state, node.ephemeralKey);
    }
    return { ...state, selectedKey: node.children[0].ephemeralKey };
  },

  toggleFold(state, key) {
    const folded = new Set(state.folded);
    if (folded.has(key)) folded.delete(key);
    else folded.add(key);
    return { ...state, folded };
  },

  foldAll(state, root) {
    const folded = new Set<string>(state.folded);
    const walk = (node: MindmapNode): void => {
      if (node.children.length > 0) folded.add(node.ephemeralKey);
      for (const child of node.children) walk(child);
    };
    walk(root);
    return { ...state, folded };
  },

  unfoldAll(state) {
    return { selectedKey: state.selectedKey, folded: new Set() };
  },
};
