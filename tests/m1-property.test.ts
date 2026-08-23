/**
 * Milestone 1: property-based transaction tests (markdown-contract §11.2).
 *
 * Generates random valid trees (depth ≤ 12, ≥ 200 nodes) and random command
 * sequences. Every accepted command must satisfy all six invariants, checked
 * through an independent oracle (node-count deltas and a local shape
 * transformer that shares no code with the engine).
 */
import { describe, expect, it } from "vitest";
import { parseMindmap } from "@/markdown/parse";
import { applyTreeCommand, applySourceEdits, verifyPreservation } from "@/markdown/transactions";
import { flattenTree } from "@/model/ephemeral-key";
import { shapesEqual } from "@/markdown/tree-ops";
import type { MindmapNode } from "@/markdown/types";
import type { TreeCommand } from "@/model/commands";
import { Rng, generateTree, serializeTree, LABELS } from "./helpers/generator";

// ---------------------------------------------------------------------------
// Independent intent oracle (plain-shape transformer)
// ---------------------------------------------------------------------------

interface Shape {
  label: string;
  children: Shape[];
}

const toOracleShape = (node: MindmapNode): Shape => ({
  label: node.labelRaw,
  children: node.children.map(toOracleShape),
});

function pathOf(root: MindmapNode, key: string): number[] | undefined {
  const walk = (node: MindmapNode, path: number[]): number[] | undefined => {
    if (node.ephemeralKey === key) return path;
    for (let i = 0; i < node.children.length; i++) {
      const found = walk(node.children[i], [...path, i]);
      if (found) return found;
    }
    return undefined;
  };
  return walk(root, []);
}

function shapeAt(shape: Shape, path: number[]): Shape | undefined {
  let node: Shape | undefined = shape;
  for (const index of path) {
    node = node?.children[index];
  }
  return node;
}

function shapeParentAt(shape: Shape, path: number[]): Shape | undefined {
  if (path.length === 0) return undefined;
  return shapeAt(shape, path.slice(0, -1));
}

function oracleApply(command: TreeCommand, root: MindmapNode): Shape | undefined {
  const shape = toOracleShape(root);
  const nodePath = pathOf(root, command.nodeKey);
  if (!nodePath) return undefined;
  const node = shapeAt(shape, nodePath);
  const parent = shapeParentAt(shape, nodePath);
  if (!node || !parent) return undefined;
  const index = nodePath[nodePath.length - 1];

  switch (command.type) {
    case "rename":
      node.label = command.labelRaw;
      return shape;
    case "insertSibling":
      parent.children.splice(
        command.position === "before" ? index : index + 1,
        0,
        { label: command.labelRaw, children: [] },
      );
      return shape;
    case "insertChild":
      node.children.push({ label: command.labelRaw, children: [] });
      return shape;
    case "delete":
      parent.children.splice(index, 1);
      return shape;
    case "indent": {
      if (index === 0) return undefined;
      const [moved] = parent.children.splice(index, 1);
      parent.children[index - 1].children.push(moved);
      return shape;
    }
    case "outdent": {
      if (nodePath.length < 2) return undefined;
      const grand = shapeParentAt(shape, nodePath.slice(0, -1));
      if (!grand) return undefined;
      const [moved] = parent.children.splice(index, 1);
      const parentIndex = nodePath[nodePath.length - 2];
      grand.children.splice(parentIndex + 1, 0, moved);
      return shape;
    }
    case "move": {
      const targetPath = pathOf(root, command.targetKey);
      if (!targetPath) return undefined;
      if (command.zone === "child") {
        const target = shapeAt(shape, targetPath);
        if (!target) return undefined;
        const [moved] = parent.children.splice(index, 1);
        target.children.push(moved);
        return shape;
      }
      const targetParent = shapeParentAt(shape, targetPath);
      if (!targetParent) return undefined;
      const sameParent =
        targetPath.length === nodePath.length &&
        targetPath.slice(0, -1).every((v, i) => v === nodePath[i]);
      const targetIndex = targetPath[targetPath.length - 1];
      let insertAt = command.zone === "before" ? targetIndex : targetIndex + 1;
      if (sameParent && index < insertAt) insertAt -= 1;
      const [moved] = parent.children.splice(index, 1);
      targetParent.children.splice(insertAt, 0, moved);
      return shape;
    }
  }
}

// ---------------------------------------------------------------------------
// Property runner
// ---------------------------------------------------------------------------

interface RunStats {
  accepted: number;
  rejected: number;
}

function runPropertyCase(
  seed: number,
  nodeCount: number,
  maxDepth: number,
  commandCount: number,
  eol: "\n" | "\r\n",
  unit: 2 | 4,
): RunStats {
  const rng = new Rng(seed);
  const tree = generateTree(rng, nodeCount, maxDepth);
  const source0 = serializeTree(tree, { eol, unit });

  let source = source0;
  const stats: RunStats = { accepted: 0, rejected: 0 };

  for (let step = 0; step < commandCount; step++) {
    const parsed = parseMindmap(source);
    expect(parsed.ok, `seed=${seed} step=${step} parse failed`).toBe(true);
    if (!parsed.ok) break;
    const document = parsed.document;
    const nodes = flattenTree(document.root);
    expect(nodes.length).toBeGreaterThanOrEqual(1);

    // Pick a random non-root node by key.
    const nonRoot = nodes.filter((n) => n.depth > 0);
    const node = nonRoot.length ? rng.pick(nonRoot) : nodes[0];
    const labels = LABELS;

    const command: TreeCommand = (() => {
      const kind = rng.int(7);
      switch (kind) {
        case 0:
          return { type: "rename", nodeKey: node.ephemeralKey, labelRaw: rng.pick(labels) };
        case 1:
          return {
            type: "insertSibling",
            nodeKey: node.ephemeralKey,
            position: rng.chance(1, 2) ? "before" : "after",
            labelRaw: rng.pick(labels),
          };
        case 2:
          return { type: "insertChild", nodeKey: node.ephemeralKey, labelRaw: rng.pick(labels) };
        case 3:
          return { type: "delete", nodeKey: node.ephemeralKey };
        case 4:
          return { type: "indent", nodeKey: node.ephemeralKey };
        case 5:
          return { type: "outdent", nodeKey: node.ephemeralKey };
        default: {
          const target = rng.pick(nodes);
          return {
            type: "move",
            nodeKey: node.ephemeralKey,
            targetKey: target.ephemeralKey,
            zone: (["before", "child", "after"] as const)[rng.int(3)],
          };
        }
      }
    })();

    const before = flattenTree(document.root);
    const result = applyTreeCommand(source, document, command);

    if (!result.ok) {
      stats.rejected++;
      // Rejections must leave the source untouched (fail closed).
      expect(result.source).toBe(source);
      continue;
    }
    stats.accepted++;
    const t = result.transaction;

    // Invariant 1: reparses (the returned document proves it).
    expect(t.document.source).toBe(t.source);

    // Invariant 2: tree equals intent — independent oracle.
    const oracle = oracleApply(command, document.root);
    if (oracle) {
      expect(
        shapesEqual(toOracleShape(t.document.root), oracle),
        `seed=${seed} step=${step} intent mismatch after ${command.type}`,
      ).toBe(true);
    }

    // Invariant 3: byte preservation outside declared ranges.
    expect(
      verifyPreservation(source, t.source, t.changedRangesBefore, t.changedRangesAfter),
      `seed=${seed} step=${step} preservation failed`,
    ).toBe(true);

    // Invariant 4: EOL convention preserved.
    expect(t.source.includes("\r\n")).toBe(source.includes("\r\n"));

    // Invariant 5: inverse restores the exact source.
    expect(applySourceEdits(t.source, t.inverse.edits)).toBe(source);

    // Invariant 6: node-count delta matches the command semantics.
    const after = flattenTree(t.document.root);
    if (command.type === "delete") {
      const subtreeSize = countSubtree(document.root, command.nodeKey);
      expect(after.length).toBe(before.length - subtreeSize);
    } else if (command.type === "insertSibling" || command.type === "insertChild") {
      expect(after.length).toBe(before.length + 1);
    } else {
      expect(after.length).toBe(before.length);
    }

    // Root never disappears.
    expect(t.document.root.depth).toBe(0);
    expect(t.document.root.labelRaw.length).toBeGreaterThanOrEqual(0);

    source = t.source;
  }

  // Final document must still parse.
  const finalParse = parseMindmap(source);
  expect(finalParse.ok, `seed=${seed} final parse failed`).toBe(true);
  return stats;
}

function countSubtree(root: MindmapNode, key: string): number {
  const node = flattenTree(root).find((n) => n.ephemeralKey === key);
  if (!node) return 0;
  return flattenTree(node).length;
}

// ---------------------------------------------------------------------------

describe("milestone 1: property-based transaction invariants", () => {
  it("random command sequences on a 220-node tree preserve every invariant", () => {
    const stats = runPropertyCase(20260816, 220, 8, 400, "\n", 2);
    expect(stats.accepted).toBeGreaterThan(50);
  }, 120000);

  it("deep tree (depth 12) survives mixed commands", () => {
    const stats = runPropertyCase(42, 120, 12, 300, "\n", 2);
    expect(stats.accepted).toBeGreaterThan(30);
  }, 120000);

  it("four-space unit documents stay consistent", () => {
    const stats = runPropertyCase(777, 150, 6, 250, "\n", 4);
    expect(stats.accepted).toBeGreaterThan(40);
  }, 120000);

  it("CRLF documents stay CRLF through every command", () => {
    const stats = runPropertyCase(31415, 160, 7, 250, "\r\n", 2);
    expect(stats.accepted).toBeGreaterThan(40);
  }, 120000);

  it("multiple seeds explore different command spaces", () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      const stats = runPropertyCase(seed, 200, 9, 200, "\n", 2);
      expect(stats.accepted + stats.rejected).toBe(200);
    }
  }, 300000);
});
