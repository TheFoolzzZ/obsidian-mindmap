/**
 * Milestone 1: history (markdown-contract §7) and performance budgets (§12).
 */
import { describe, expect, it } from "vitest";
import { parseMindmap } from "@/markdown/parse";
import { applyTreeCommand } from "@/markdown/transactions";
import { HistoryStack } from "@/model/history";
import { flattenTree } from "@/model/ephemeral-key";
import { generateTree, serializeTree, Rng } from "./helpers/generator";

function parseOk(source: string) {
  const result = parseMindmap(source);
  if (!result.ok) throw new Error("parse failed");
  return result.document;
}

describe("milestone 1: history stack", () => {
  it("undo restores exact prior source and selection key", () => {
    const source = "# Root\n\n- A\n- B\n";
    const document = parseOk(source);
    const key = flattenTree(document.root).find((n) => n.labelRaw === "B")!.ephemeralKey;
    const result = applyTreeCommand(source, document, {
      type: "rename", nodeKey: key, labelRaw: "Renamed",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const history = new HistoryStack();
    history.push({ type: "rename", nodeKey: key, labelRaw: "Renamed" }, result.transaction, source);

    expect(history.canUndo).toBe(true);
    const undone = history.undo(result.transaction.source);
    expect(undone?.source).toBe(source);
    expect(undone?.selectionKey).toBe(key);
    expect(history.canUndo).toBe(false);
    expect(history.canRedo).toBe(true);
  });

  it("redo applies the original transaction again", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const result = applyTreeCommand(source, document, {
      type: "insertChild", nodeKey: document.root.ephemeralKey, labelRaw: "New",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const history = new HistoryStack();
    history.push({ type: "insertChild", nodeKey: document.root.ephemeralKey, labelRaw: "New" }, result.transaction, source);

    const undone = history.undo(result.transaction.source);
    expect(undone?.source).toBe(source);

    const redone = history.redo(source);
    expect(redone?.source).toBe(result.transaction.source);
    expect(history.canUndo).toBe(true);
    expect(history.canRedo).toBe(false);
  });

  it("new commands clear redo", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const key = flattenTree(document.root).find((n) => n.labelRaw === "A")!.ephemeralKey;
    const r1 = applyTreeCommand(source, document, { type: "rename", nodeKey: key, labelRaw: "One" });
    expect(r1.ok).toBe(true);
    if (!r1.ok) return;
    const d2 = parseOk(r1.transaction.source);
    const r2 = applyTreeCommand(r1.transaction.source, d2, {
      type: "rename", nodeKey: flattenTree(d2.root).find((n) => n.labelRaw === "One")!.ephemeralKey, labelRaw: "Two",
    });
    expect(r2.ok).toBe(true);
    if (!r2.ok) return;

    const history = new HistoryStack();
    history.push({ type: "rename", nodeKey: key, labelRaw: "One" }, r1.transaction, source);
    history.undo(r1.transaction.source);
    expect(history.canRedo).toBe(true);
    history.push(
      { type: "rename", nodeKey: flattenTree(d2.root).find((n) => n.labelRaw === "One")!.ephemeralKey, labelRaw: "Two" },
      r2.transaction,
      r1.transaction.source,
    );
    expect(history.canRedo).toBe(false);
  });

  it("undo refuses to run against a diverged source", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const key = flattenTree(document.root).find((n) => n.labelRaw === "A")!.ephemeralKey;
    const result = applyTreeCommand(source, document, { type: "rename", nodeKey: key, labelRaw: "X" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const history = new HistoryStack();
    history.push({ type: "rename", nodeKey: key, labelRaw: "X" }, result.transaction, source);
    const diverged = history.undo("# Root\n\n- A\n- EXTERNAL\n");
    expect(diverged).toBeUndefined();
  });

  it("external revision clears history unless byte-identical", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const key = flattenTree(document.root).find((n) => n.labelRaw === "A")!.ephemeralKey;
    const result = applyTreeCommand(source, document, { type: "rename", nodeKey: key, labelRaw: "X" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const history = new HistoryStack();
    history.push({ type: "rename", nodeKey: key, labelRaw: "X" }, result.transaction, source);

    history.externalRevision(result.transaction.source);
    expect(history.canUndo).toBe(true);

    const history2 = new HistoryStack();
    history2.push({ type: "rename", nodeKey: key, labelRaw: "X" }, result.transaction, source);
    history2.externalRevision("# Totally different\n");
    expect(history2.canUndo).toBe(false);
    expect(history2.canRedo).toBe(false);
  });
});

describe("milestone 1: performance budgets (§12)", () => {
  it("parses a 500-node document well under 100ms", () => {
    const rng = new Rng(500);
    const tree = generateTree(rng, 500, 9);
    const source = serializeTree(tree, { eol: "\n", unit: 2 });
    const warmup = parseMindmap(source);
    expect(warmup.ok).toBe(true);

    const t0 = performance.now();
    for (let i = 0; i < 5; i++) parseMindmap(source);
    const perParse = (performance.now() - t0) / 5;
    expect(perParse).toBeLessThan(100);
  });

  it("completes a single structural edit round-trip under 50ms", () => {
    const rng = new Rng(501);
    const tree = generateTree(rng, 500, 9);
    const source = serializeTree(tree, { eol: "\n", unit: 2 });
    const document = parseOk(source);
    const nodes = flattenTree(document.root).filter((n) => n.depth > 0);
    const target = nodes[Math.floor(nodes.length / 2)];

    const t0 = performance.now();
    const result = applyTreeCommand(source, document, {
      type: "insertSibling", nodeKey: target.ephemeralKey, position: "after", labelRaw: "Perf node",
    });
    const elapsed = performance.now() - t0;
    expect(result.ok).toBe(true);
    expect(elapsed).toBeLessThan(50);
  });
});
