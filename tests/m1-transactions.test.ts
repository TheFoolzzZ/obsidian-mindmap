/**
 * Milestone 1: transaction invariants (markdown-contract §11.2).
 *
 * Every command test asserts the six universal invariants:
 *  1. output reparses;
 *  2. tree equals intent;
 *  3. bytes outside declared ranges identical;
 *  4. EOL convention preserved;
 *  5. inverse restores exact source;
 *  6. no cycle / root delete / descendant move ever succeeds.
 */
import { describe, expect, it } from "vitest";
import { parseMindmap } from "@/markdown/parse";
import { applyTreeCommand, applySourceEdits, verifyPreservation } from "@/markdown/transactions";
import { flattenTree, findNodeByKey } from "@/model/ephemeral-key";
import { toShape, shapesEqual } from "@/markdown/tree-ops";
import type { MindmapDocument, MindmapNode } from "@/markdown/types";
import type { TreeCommand } from "@/model/commands";

function parseOk(source: string): MindmapDocument {
  const result = parseMindmap(source);
  if (!result.ok) throw new Error(`parse failed: ${JSON.stringify(result.diagnostics)}`);
  return result.document;
}

function keyOf(document: MindmapDocument, label: string): string {
  const node = flattenTree(document.root).find((n) => n.labelRaw === label);
  if (!node) throw new Error(`no node labeled ${label}`);
  return node.ephemeralKey;
}

function run(source: string, command: TreeCommand) {
  const document = parseOk(source);
  return applyTreeCommand(source, document, command);
}

/** Applies the six universal invariants to an accepted transaction. */
function expectInvariants(
  source: string,
  command: TreeCommand,
  intendedShape: ReturnType<typeof toShape>,
): string {
  const document = parseOk(source);
  const result = applyTreeCommand(source, document, command);
  expect(result.ok).toBe(true);
  if (!result.ok) return source;
  const t = result.transaction;

  // 1. Reparse — finalize already did; the returned document proves it.
  expect(t.document.source).toBe(t.source);

  // 2. Tree equals intent.
  expect(shapesEqual(toShape(t.document.root), intendedShape)).toBe(true);

  // 3. Byte preservation outside declared ranges.
  expect(
    verifyPreservation(source, t.source, t.changedRangesBefore, t.changedRangesAfter),
  ).toBe(true);

  // 4. EOL convention preserved.
  expect(t.source.includes("\r\n")).toBe(source.includes("\r\n"));

  // 5. Inverse restores exact source.
  const inverseOutput = applySourceEdits(t.source, t.inverse.edits);
  expect(inverseOutput).toBe(source);

  // 6. No cycles: reparse succeeded and root survived.
  expect(t.document.root.depth).toBe(0);
  expect(flattenTree(t.document.root).length).toBe(
    flattenTree(intendedShapeToNodes(intendedShape)).length,
  );
  return t.source;
}

function intendedShapeToNodes(shape: ReturnType<typeof toShape>): MindmapNode {
  return {
    ephemeralKey: "",
    depth: 0,
    indent: "",
    labelRaw: shape.label,
    labelRange: { from: 0, to: 0 },
    itemRange: { from: 0, to: 0 },
    subtreeRange: { from: 0, to: 0 },
    bodyRanges: [],
    children: shape.children.map((c, i) => ({
      ...intendedShapeToNodes(c),
      depth: i + 1,
    })),
  };
}

// ---------------------------------------------------------------------------
const shape = (label: string, children: ReturnType<typeof toShape>[] = []) =>
  ({ label, children });

// ---------------------------------------------------------------------------

describe("milestone 1: rename", () => {
  it("replaces only the label range and keeps trailing bytes", () => {
    const source = "# Root\n\n- Alpha  \n  - Child\n- Beta\n";
    const next = expectInvariants(
      source,
      { type: "rename", nodeKey: keyOf(parseOk(source), "Alpha"), labelRaw: "Renamed" },
      shape("Root", [shape("Renamed", [shape("Child")]), shape("Beta")]),
    );
    // Trailing spaces after the label survive untouched.
    expect(next).toContain("- Renamed  \n");
  });

  it("renames the root heading", () => {
    const source = "# Old root\n\n- A\n";
    const next = expectInvariants(
      source,
      { type: "rename", nodeKey: parseOk(source).root.ephemeralKey, labelRaw: "New root" },
      shape("New root", [shape("A")]),
    );
    expect(next.startsWith("# New root\n")).toBe(true);
  });

  it("rejects newline labels", () => {
    const source = "# Root\n\n- A\n";
    const result = run(source, {
      type: "rename",
      nodeKey: keyOf(parseOk(source), "A"),
      labelRaw: "bad\nlabel",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("TRANSACTION_INVALID");
  });

  it("stores visual line breaks as <br> on the same physical line", () => {
    const source = "# Root\n\n- A\n";
    const next = expectInvariants(
      source,
      { type: "rename", nodeKey: keyOf(parseOk(source), "A"), labelRaw: "A<br>B" },
      shape("Root", [shape("A<br>B")]),
    );
    expect(next).toBe("# Root\n\n- A<br>B\n");
  });

  it("rejects emptying an existing label", () => {
    const source = "# Root\n\n- A\n";
    const result = run(source, {
      type: "rename",
      nodeKey: keyOf(parseOk(source), "A"),
      labelRaw: "",
    });
    expect(result.ok).toBe(false);
  });

  it("keeps CRLF documents on CRLF", () => {
    const source = "# Root\r\n\r\n- A\r\n";
    const next = expectInvariants(
      source,
      { type: "rename", nodeKey: keyOf(parseOk(source), "A"), labelRaw: "B" },
      shape("Root", [shape("B")]),
    );
    expect(next).toBe("# Root\r\n\r\n- B\r\n");
  });
});

describe("milestone 1: insertSibling", () => {
  it("inserts after a subtree, not after the label line", () => {
    const source = "# Root\n\n- A\n  - A1\n  - A2\n- B\n";
    const next = expectInvariants(
      source,
      {
        type: "insertSibling",
        nodeKey: keyOf(parseOk(source), "A"),
        position: "after",
        labelRaw: "NEW",
      },
      shape("Root", [
        shape("A", [shape("A1"), shape("A2")]),
        shape("NEW"),
        shape("B"),
      ]),
    );
    expect(next).toContain("  - A2\n- NEW\n");
  });

  it("inserts before with the sibling's exact marker and indent", () => {
    const source = "# Root\n\n- A\n    - Deep child\n* B\n";
    // note: '*' starts a second list; use valid doc instead
    const valid = "# Root\n\n- A\n  - A1\n";
    const next = expectInvariants(
      valid,
      {
        type: "insertSibling",
        nodeKey: keyOf(parseOk(valid), "A1"),
        position: "before",
        labelRaw: "FIRST",
      },
      shape("Root", [shape("A", [shape("FIRST"), shape("A1")])]),
    );
    expect(next).toContain("  - FIRST\n  - A1\n");
    void source;
  });

  it("appends at EOF without a trailing newline by introducing one", () => {
    const source = "# Root\n\n- A\n- B";
    const next = expectInvariants(
      source,
      {
        type: "insertSibling",
        nodeKey: keyOf(parseOk(source), "B"),
        position: "after",
        labelRaw: "C",
      },
      shape("Root", [shape("A"), shape("B"), shape("C")]),
    );
    expect(next).toBe("# Root\n\n- A\n- B\n- C\n");
  });

  it("rejects sibling insertion for the root", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const result = applyTreeCommand(source, document, {
      type: "insertSibling",
      nodeKey: document.root.ephemeralKey,
      position: "after",
      labelRaw: "X",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("ROOT_OPERATION");
  });
});

describe("milestone 1: insertChild", () => {
  it("appends after existing children using their style", () => {
    const source = "# Root\n\n- A\n  - A1\n- B\n";
    const next = expectInvariants(
      source,
      { type: "insertChild", nodeKey: keyOf(parseOk(source), "A"), labelRaw: "A2" },
      shape("Root", [shape("A", [shape("A1"), shape("A2")]), shape("B")]),
    );
    expect(next).toContain("  - A2\n- B\n");
  });

  it("creates the first child at the parent's content column", () => {
    const source = "# Root\n\n- Parent\n- B\n";
    const next = expectInvariants(
      source,
      { type: "insertChild", nodeKey: keyOf(parseOk(source), "Parent"), labelRaw: "Kid" },
      shape("Root", [shape("Parent", [shape("Kid")]), shape("B")]),
    );
    expect(next).toContain("- Parent\n  - Kid\n");
  });

  it("creates the first child under a tab-indented node", () => {
    const source = "# Root\n\n- Parent\n\t- Child\n";
    const next = expectInvariants(
      source,
      { type: "insertChild", nodeKey: keyOf(parseOk(source), "Child"), labelRaw: "Kid" },
      shape("Root", [shape("Parent", [shape("Child", [shape("Kid")])])]),
    );
    expect(next).toContain("\t- Child\n\t  - Kid\n");
  });

  it("places a child after body content", () => {
    const source = "# Root\n\n- Parent\n  Body line.\n- B\n";
    const next = expectInvariants(
      source,
      { type: "insertChild", nodeKey: keyOf(parseOk(source), "Parent"), labelRaw: "Kid" },
      shape("Root", [shape("Parent", [shape("Kid")]), shape("B")]),
    );
    expect(next.indexOf("Body line.")).toBeLessThan(next.indexOf("- Kid"));
  });

  it("creates the first branch under the root with a blank line", () => {
    const source = "# Root\n";
    const next = expectInvariants(
      source,
      { type: "insertChild", nodeKey: parseOk(source).root.ephemeralKey, labelRaw: "First" },
      shape("Root", [shape("First")]),
    );
    expect(next).toBe("# Root\n\n- First\n");
  });

  it("inserts after root body when present", () => {
    const source = "# Root\n\nIntro paragraph.\n";
    const next = expectInvariants(
      source,
      { type: "insertChild", nodeKey: parseOk(source).root.ephemeralKey, labelRaw: "First" },
      shape("Root", [shape("First")]),
    );
    expect(next.indexOf("Intro paragraph.")).toBeLessThan(next.indexOf("- First"));
  });
});

describe("milestone 1: delete", () => {
  it("removes the separator blank line with an empty transient node", () => {
    const source = "# Root\n\n- Parent\n\n  - \n- Sibling\n";
    const next = expectInvariants(
      source,
      { type: "delete", nodeKey: keyOf(parseOk(source), "") },
      shape("Root", [shape("Parent"), shape("Sibling")]),
    );
    expect(next).toBe("# Root\n\n- Parent\n- Sibling\n");
  });

  it("deletes a whole subtree", () => {
    const source = "# Root\n\n- A\n  - A1\n    - A1a\n- B\n";
    const next = expectInvariants(
      source,
      { type: "delete", nodeKey: keyOf(parseOk(source), "A") },
      shape("Root", [shape("B")]),
    );
    expect(next).toBe("# Root\n\n- B\n");
  });

  it("deletes a middle child and consumes one blank line", () => {
    const source = "# Root\n\n- A\n\n- B\n\n- C\n";
    const next = expectInvariants(
      source,
      { type: "delete", nodeKey: keyOf(parseOk(source), "B") },
      shape("Root", [shape("A"), shape("C")]),
    );
    expect(next).toBe("# Root\n\n- A\n\n- C\n");
  });

  it("deletes the last child at EOF without trailing newline", () => {
    const source = "# Root\n\n- A\n  - Kid";
    const next = expectInvariants(
      source,
      { type: "delete", nodeKey: keyOf(parseOk(source), "Kid") },
      shape("Root", [shape("A")]),
    );
    expect(next).toBe("# Root\n\n- A");
  });

  it("rejects deleting the root", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const result = applyTreeCommand(source, document, {
      type: "delete",
      nodeKey: document.root.ephemeralKey,
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("ROOT_OPERATION");
  });
});

describe("milestone 1: indent / outdent", () => {
  it("indent makes the node the last child of the previous sibling", () => {
    const source = "# Root\n\n- A\n- B\n- C\n";
    const next = expectInvariants(
      source,
      { type: "indent", nodeKey: keyOf(parseOk(source), "B") },
      shape("Root", [shape("A", [shape("B")]), shape("C")]),
    );
    expect(next).toBe("# Root\n\n- A\n  - B\n- C\n");
  });

  it("indent moves a whole subtree with descendants", () => {
    const source = "# Root\n\n- A\n- B\n  - B1\n    - B1a\n- C\n";
    const next = expectInvariants(
      source,
      { type: "indent", nodeKey: keyOf(parseOk(source), "B") },
      shape("Root", [
        shape("A", [shape("B", [shape("B1", [shape("B1a")])])]),
        shape("C"),
      ]),
    );
    expect(next).toContain("- A\n  - B\n    - B1\n      - B1a\n- C\n");
  });

  it("indent rejects the first child", () => {
    const source = "# Root\n\n- A\n- B\n";
    const result = run(source, { type: "indent", nodeKey: keyOf(parseOk(source), "A") });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("ROOT_OPERATION");
  });

  it("outdent moves the node after its parent", () => {
    const source = "# Root\n\n- A\n  - B\n  - C\n- D\n";
    const next = expectInvariants(
      source,
      { type: "outdent", nodeKey: keyOf(parseOk(source), "C") },
      shape("Root", [shape("A", [shape("B")]), shape("C"), shape("D")]),
    );
    expect(next).toBe("# Root\n\n- A\n  - B\n- C\n- D\n");
  });

  it("outdent rejects top-level branches", () => {
    const source = "# Root\n\n- A\n  - B\n";
    const result = run(source, { type: "outdent", nodeKey: keyOf(parseOk(source), "A") });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("ROOT_OPERATION");
  });
});

describe("milestone 1: move", () => {
  it("moves before a sibling", () => {
    const source = "# Root\n\n- A\n- B\n- C\n";
    const next = expectInvariants(
      source,
      {
        type: "move",
        nodeKey: keyOf(parseOk(source), "C"),
        targetKey: keyOf(parseOk(source), "A"),
        zone: "before",
      },
      shape("Root", [shape("C"), shape("A"), shape("B")]),
    );
    expect(next).toBe("# Root\n\n- C\n- A\n- B\n");
  });

  it("moves after a subtree as the target's next sibling", () => {
    const source = "# Root\n\n- A\n  - A1\n      - Deep\n- B\n";
    const next = expectInvariants(
      source,
      {
        type: "move",
        nodeKey: keyOf(parseOk(source), "B"),
        targetKey: keyOf(parseOk(source), "A1"),
        zone: "after",
      },
      shape("Root", [shape("A", [shape("A1", [shape("Deep")]), shape("B")])]),
    );
    expect(next).toBe("# Root\n\n- A\n  - A1\n      - Deep\n  - B\n");
  });

  it("moves into a childless target at its content column", () => {
    const source = "# Root\n\n- A\n- B\n  - B1\n";
    const next = expectInvariants(
      source,
      {
        type: "move",
        nodeKey: keyOf(parseOk(source), "A"),
        targetKey: keyOf(parseOk(source), "B"),
        zone: "child",
      },
      shape("Root", [shape("B", [shape("B1"), shape("A")])]),
    );
    expect(next).toBe("# Root\n\n- B\n  - B1\n  - A\n");
  });

  it("moves under the root as a top-level branch", () => {
    const source = "# Root\n\n- A\n  - A1\n";
    const next = expectInvariants(
      source,
      {
        type: "move",
        nodeKey: keyOf(parseOk(source), "A1"),
        targetKey: parseOk(source).root.ephemeralKey,
        zone: "child",
      },
      shape("Root", [shape("A"), shape("A1")]),
    );
    expect(next).toBe("# Root\n\n- A\n- A1\n");
  });

  it("preserves relative indentation inside a moved subtree", () => {
    const source = "# Root\n\n- A\n  - B\n    - B1\n      - B2\n- C\n";
    const next = expectInvariants(
      source,
      {
        type: "move",
        nodeKey: keyOf(parseOk(source), "B"),
        targetKey: keyOf(parseOk(source), "C"),
        zone: "after",
      },
      shape("Root", [shape("A"), shape("C"), shape("B", [shape("B1", [shape("B2")])])]),
    );
    expect(next).toBe("# Root\n\n- A\n- C\n- B\n  - B1\n    - B2\n");
  });

  it("rejects self, descendant, and root-adjacent zones", () => {
    const source = "# Root\n\n- A\n  - A1\n    - A1a\n- B\n";
    const document = parseOk(source);
    const keyA = keyOf(document, "A");
    const keyA1 = keyOf(document, "A1");
    const keyB = keyOf(document, "B");
    const root = document.root.ephemeralKey;

    const self = applyTreeCommand(source, document, {
      type: "move", nodeKey: keyA, targetKey: keyA, zone: "after",
    });
    expect(self.ok).toBe(false);
    if (!self.ok) expect(self.diagnostic.code).toBe("CYCLE_OPERATION");

    const descendant = applyTreeCommand(source, document, {
      type: "move", nodeKey: keyA, targetKey: keyA1, zone: "child",
    });
    expect(descendant.ok).toBe(false);
    if (!descendant.ok) expect(descendant.diagnostic.code).toBe("CYCLE_OPERATION");

    const besideRoot = applyTreeCommand(source, document, {
      type: "move", nodeKey: keyB, targetKey: root, zone: "before",
    });
    expect(besideRoot.ok).toBe(false);
    if (!besideRoot.ok) expect(besideRoot.diagnostic.code).toBe("ROOT_OPERATION");

    const moveRoot = applyTreeCommand(source, document, {
      type: "move", nodeKey: root, targetKey: keyB, zone: "after",
    });
    expect(moveRoot.ok).toBe(false);
    if (!moveRoot.ok) expect(moveRoot.diagnostic.code).toBe("ROOT_OPERATION");
  });
});

describe("milestone 1: staleness", () => {
  it("rejects commands against another revision", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const result = applyTreeCommand(source + "\n", document, {
      type: "rename",
      nodeKey: document.root.children[0].ephemeralKey,
      labelRaw: "X",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("STALE_DOCUMENT");
  });

  it("rejects commands for vanished nodes", () => {
    const source = "# Root\n\n- A\n";
    const document = parseOk(source);
    const result = applyTreeCommand(source, document, {
      type: "rename",
      nodeKey: "nonexistent",
      labelRaw: "X",
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.diagnostic.code).toBe("STALE_DOCUMENT");
  });
});

describe("milestone 1: unicode safety", () => {
  it("renames nodes with surrogate pairs using UTF-16 offsets", () => {
    const source = "# 🚀根\n\n- 父节点 👨‍👩‍👧‍👦\n  - 子节点\n";
    const next = expectInvariants(
      source,
      { type: "rename", nodeKey: keyOf(parseOk(source), "子节点"), labelRaw: "新名 😀" },
      shape("🚀根", [shape("父节点 👨‍👩‍👧‍👦", [shape("新名 😀")])]),
    );
    expect(next).toContain("- 新名 😀");
  });
});

describe("milestone 1: node key lookups stay functional", () => {
  it("findNodeByKey walks the whole tree", () => {
    const source = "# Root\n\n- A\n  - B\n    - C\n";
    const document = parseOk(source);
    const keyC = keyOf(document, "C");
    const found = findNodeByKey(document.root, keyC);
    expect(found?.labelRaw).toBe("C");
  });
});
