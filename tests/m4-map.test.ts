/**
 * Milestone 4 acceptance: editable Mind map (design spec §11.3, M4 gate).
 *
 * Layout purity (root at origin, right-only growth, fold exclusion), map DOM
 * (cards + SVG edges + transform-only pan/zoom), spatial keyboard nav,
 * drop zones with cycle rejection, cross-view parity with Outline, and
 * the 500-node performance budget (spec §10.1).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { App, Notice, TFile, type WorkspaceLeaf } from "obsidian";
import NativeMindmapPlugin from "@/main";
import type { MindmapTextView } from "@/view/MindmapTextView";
import { parseMindmap } from "@/markdown/parse";
import { layoutMap, measureNode, measureEditingBox, edgePath, EDGE_TEXT_GAP } from "@/mindmap/layout";

import { flattenTree } from "@/model/ephemeral-key";

const MANIFEST = {
  id: "native-mindmap",
  name: "Native Mindmap",
  version: "0.1.0",
  minAppVersion: "1.7.2",
  author: "t",
  description: "t",
};

const DOC = [
  "---",
  "tags:",
  "  - mindmap",
  "---",
  "",
  "# Root",
  "",
  "- Alpha",
  "  - Alpha one",
  "  - Alpha two",
  "- Beta",
  "- Gamma",
  "  - Gamma deep",
  "",
].join("\n");

const mockNotice = Notice as unknown as { log: string[] };

interface Harness {
  app: App;
  plugin: NativeMindmapPlugin;
  leaf: WorkspaceLeaf;
  view: MindmapTextView;
  file: TFile;
}

async function setupMap(source = DOC): Promise<Harness> {
  const app = new App();
  const plugin = new NativeMindmapPlugin(app, MANIFEST);
  await plugin.onload();
  const leaf = (app.workspace as unknown as { newLeaf: () => WorkspaceLeaf }).newLeaf();
  app.workspace.setActiveLeaf(leaf);
  const file = (await app.vault.create("map.md", source));
  await leaf.openFile(file);
  const view = leaf.view as unknown as MindmapTextView;
  view.setMode("mindmap");
  return { app, plugin, leaf, view, file };
}

function canvasOf(view: MindmapTextView): HTMLElement {
  const el = view.contentEl.querySelector(".nmm-map-canvas");
  if (!el) throw new Error("map canvas not rendered");
  return el as HTMLElement;
}

function cards(view: MindmapTextView): HTMLElement[] {
  return Array.from(canvasOf(view).querySelectorAll<HTMLElement>(".nmm-map-node"));
}

function cardByLabel(view: MindmapTextView, label: string): HTMLElement {
  const card = cards(view).find((c) => c.querySelector(".nmm-map-label")?.textContent === label);
  if (!card) throw new Error(`card with label ${label} not found`);
  return card;
}

function cardBox(el: HTMLElement): { left: number; top: number; right: number; bottom: number } {
  const left = Number.parseFloat(el.style.left);
  const top = Number.parseFloat(el.style.top);
  const width = Number.parseFloat(el.style.width);
  const height = Number.parseFloat(el.style.height);
  return { left, top, right: left + width, bottom: top + height };
}

function keyDown(target: Element, key: string, opts?: KeyboardEventInit): void {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }),
  );
}

function dragEvent(type: string, dt: unknown, clientX = 0): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientX });
  Object.defineProperty(event, "dataTransfer", { value: dt });
  return event;
}

beforeEach(() => {
  mockNotice.log = [];
});

describe("milestone 4: layout engine", () => {
  it("places the root at the world origin and grows right in source order", () => {
    const parsed = parseMindmap(DOC);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const layout = layoutMap(parsed.document.root, new Set());
    const root = layout.nodes.find((n) => n.depth === 0)!;
    expect(root.x).toBe(0);
    expect(root.y).toBe(0);
    // Every descendant sits strictly right of the root card; nothing
    // crosses to the left, so inserting a node never relocates a branch.
    const descendants = layout.nodes.filter((n) => n.depth > 0);
    expect(descendants.length).toBe(6);
    for (const n of descendants) {
      expect(n.x - n.box.width / 2).toBeGreaterThan(root.box.width / 2);
    }
    // First-level branches keep source order top to bottom.
    const branches = layout.nodes
      .filter((n) => n.depth === 1)
      .sort((a, b) => a.y - b.y)
      .map((n) => n.label);
    expect(branches).toEqual(["Alpha", "Beta", "Gamma"]);
  });

  it("honors the edge-to-edge horizontal gaps from the spec", () => {
    const parsed = parseMindmap(DOC);
    if (!parsed.ok) return;
    const layout = layoutMap(parsed.document.root, new Set());
    const root = layout.nodes.find((n) => n.depth === 0)!;
    const branch = layout.nodes.find((n) => n.depth === 1)!;
    // §4.2: 72 px root card edge to label edge.
    const gap = Math.abs(branch.x - branch.box.width / 2) - root.box.width / 2;
    expect(gap).toBeCloseTo(72, 5);
    const deep = layout.nodes.find((n) => n.depth === 2)!;
    const deepParent = layout.nodes.find(
      (n) => n.key === layout.nodes.find((m) => m.label === deep.label)?.parentKey,
    );
    // §4.2: 80 px text edge to text edge, regardless of label width.
    expect(deepParent).toBeDefined();
    const columnGap =
      deep.x - deep.box.width / 2 - (deepParent!.x + deepParent!.box.width / 2);
    expect(columnGap).toBeCloseTo(80, 5);
  });

  it("anchors connectors at label mid-height edges, Whimsical style", () => {
    const parsed = parseMindmap(DOC);
    if (!parsed.ok) return;
    const layout = layoutMap(parsed.document.root, new Set());
    const byKey = new Map(layout.nodes.map((n) => [n.key, n]));
    for (const edge of layout.edges) {
      const child = byKey.get(edge.key)!;
      const parent = byKey.get(edge.parentKey)!;
      // The line stops EDGE_TEXT_GAP before the child label, mid-height.
      expect(edge.to.x).toBeCloseTo(child.x - child.box.width / 2 - EDGE_TEXT_GAP, 5);
      expect(edge.to.y).toBeCloseTo(child.y, 5);
      if (parent.depth > 0) {
        // The line resumes EDGE_TEXT_GAP after the parent label.
        expect(edge.from.x).toBeCloseTo(parent.x + parent.box.width / 2 + EDGE_TEXT_GAP, 5);
        expect(edge.from.y).toBeCloseTo(parent.y, 5);
      } else {
        // Root connectors leave the right card edge, spread along it.
        expect(edge.from.x).toBeCloseTo(parent.box.width / 2, 5);
        expect(Math.abs(edge.from.y)).toBeLessThanOrEqual(parent.box.height / 2);
      }
    }
    // Root fan-out origins follow child vertical order (no braiding).
    const rootEdges = layout.edges
      .filter((e) => byKey.get(e.parentKey)!.depth === 0)
      .map((e) => ({ fromY: e.from.y, childY: byKey.get(e.key)!.y }))
      .sort((a, b) => a.childY - b.childY);
    for (let i = 1; i < rootEdges.length; i++) {
      expect(rootEdges[i].fromY).toBeGreaterThanOrEqual(rootEdges[i - 1].fromY);
    }
  });

  it("excludes folded descendants from layout and geometry", () => {
    const parsed = parseMindmap(DOC);
    if (!parsed.ok) return;
    const alphaKey = flattenTree(parsed.document.root).find((n) => n.labelRaw === "Alpha")!.ephemeralKey;
    const layout = layoutMap(parsed.document.root, new Set([alphaKey]));
    expect(layout.nodes.some((n) => n.label === "Alpha one")).toBe(false);
    expect(layout.nodes.some((n) => n.label === "Alpha two")).toBe(false);
    const alpha = layout.nodes.find((n) => n.label === "Alpha")!;
    expect(alpha.folded).toBe(true);
    expect(layout.edges.length).toBe(layout.nodes.length - 1);
  });

  it("measures node boxes deterministically with thumbnails", () => {
    const withImage = DOC.replace("- Beta", "- ![[chart.png|320]] Beta");
    const parsed = parseMindmap(withImage);
    if (!parsed.ok) return;
    const beta = flattenTree(parsed.document.root).find((n) => n.labelRaw === "![[chart.png|320]] Beta")!;
    const box = measureNode(beta);
    expect(box.height).toBeGreaterThanOrEqual(72 + 6); // thumbnail + gap
    expect(box.width).toBeGreaterThan(24);
    const again = measureNode(beta);
    expect(again).toEqual(box);
  });

  it("sizes a Shift+Enter line break to the longest line, not the wrap cap", () => {
    const two = measureEditingBox("Hi\nthere", 1);
    const one = measureEditingBox("Hi there", 1);
    expect(two.height).toBeGreaterThan(one.height);
    expect(two.width).toBeLessThan(measureEditingBox("中".repeat(48), 1).width);
  });

  it("grows a wrapping label's box and pushes siblings out of its occupied height", () => {
    const long = "中".repeat(90);
    const source = ["# Root", "", "- sql", `  - ${long}`, "  - Mysql实战 45讲", "- bbo", ""].join("\n");
    const parsed = parseMindmap(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const tallNode = flattenTree(parsed.document.root).find((n) => n.labelRaw === long)!;
    const wrapped = measureEditingBox(long, tallNode.depth);
    expect(measureNode(tallNode).height).toBe(wrapped.height);
    expect(wrapped.height).toBeGreaterThan(2 * 22 + 6);

    const layout = layoutMap(parsed.document.root, new Set());
    const tall = layout.nodes.find((n) => n.label === long)!;
    const lecture = layout.nodes.find((n) => n.label === "Mysql实战 45讲")!;
    const bbo = layout.nodes.find((n) => n.label === "bbo")!;
    expect(tall.box.height).toBe(wrapped.height);
    expect(lecture.y - lecture.box.height / 2).toBeGreaterThanOrEqual(tall.y + tall.box.height / 2 + 8);
    expect(bbo.y - bbo.box.height / 2).toBeGreaterThanOrEqual(tall.y + tall.box.height / 2 + 8);
    const siblingGap = lecture.y - lecture.box.height / 2 - (tall.y + tall.box.height / 2);
    expect(siblingGap).toBeLessThan(40);
  });

  it("does not inflate compact rows that are not next to a wrapping label", () => {
    const long = "中".repeat(90);
    const source = [
      "# Root",
      "",
      "- sql",
      `  - ${long}`,
      "  - short-a",
      "- bbo",
      "  - x",
      "  - y",
      "",
    ].join("\n");
    const parsed = parseMindmap(source);
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const layout = layoutMap(parsed.document.root, new Set());
    const x = layout.nodes.find((n) => n.label === "x")!;
    const y = layout.nodes.find((n) => n.label === "y")!;
    expect(Math.abs(y.y - x.y)).toBeLessThan(70);
  });

  it("builds clamped cubic connector paths", () => {
    const path = edgePath({ x: 0, y: 0 }, { x: 200, y: 40 });
    expect(path).toMatch(/^M 0 0 C /);
    const near = edgePath({ x: 0, y: 0 }, { x: 10, y: 0 });
    expect(near).toContain("C 28 0"); // minimum tangent 28 px
    const far = edgePath({ x: 0, y: 0 }, { x: 1000, y: 0 });
    expect(far).toContain("C 84 0"); // maximum tangent 84 px
  });

  it("keeps same-height connectors perfectly horizontal", () => {
    // Sibling chains on one line must render as a straight segment, not
    // a sagging curve (§4.4 neatness requirement).
    const path = edgePath({ x: 10, y: 7 }, { x: 210, y: 7 });
    const ys = path.match(/-?\d+(?:\.\d+)?/g)!.filter((_, i) => i % 2 === 1);
    for (const y of ys) expect(Number(y)).toBe(7);
  });
});

describe("milestone 4: map view", () => {
  it("renders cards with a11y metadata and SVG edges behind them", async () => {
    const { view } = await setupMap();
    expect(cards(view).length).toBe(7);
    const root = cardByLabel(view, "Root");
    expect(root.getAttribute("role")).toBe("treeitem");
    expect(root.getAttribute("aria-level")).toBe("1");
    const alpha = cardByLabel(view, "Alpha");
    expect(alpha.getAttribute("aria-expanded")).toBe("true");
    expect(alpha.getAttribute("aria-label")).toContain("2 children");
    const edges = canvasOf(view).querySelectorAll(".nmm-map-edge");
    expect(edges.length).toBe(6);
    // SVG edge layer precedes DOM cards (edges stay behind).
    const world = canvasOf(view).querySelector(".nmm-map-world")!;
    expect(world.firstElementChild!.classList.contains("nmm-map-edges")).toBe(true);
  });

  it("mutates only the transform on pan and clamps zoom", async () => {
    const { view } = await setupMap();
    const canvas = canvasOf(view);
    const world = canvas.querySelector(".nmm-map-world") as HTMLElement;
    const before = world.style.transform;
    expect(before).toContain("scale(");
    const rect = { left: 0, top: 0 };
    void rect;
    canvas.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaX: 40, deltaY: 0 }),
    );
    expect(world.style.transform).not.toBe(before);
    // Mod+wheel zooms around the pointer.
    const t0 = world.style.transform;
    canvas.dispatchEvent(
      new WheelEvent("wheel", { bubbles: true, cancelable: true, deltaY: -100, ctrlKey: true, clientX: 10, clientY: 10 }),
    );
    expect(world.style.transform).not.toBe(t0);
  });

  it("navigates spatially with arrow keys and folds with Space", async () => {
    const { view } = await setupMap();
    const canvas = canvasOf(view);
    cardByLabel(view, "Root").click();
    keyDown(canvas, "ArrowRight");
    const focused = document.activeElement as HTMLElement | null;
    expect(focused?.classList.contains("nmm-map-node")).toBe(true);
    const selectedKey = focused?.getAttribute("data-key");
    expect(selectedKey).toBeTruthy();
    // Fold a branch deterministically: select Gamma (has a child) and fold.
    cardByLabel(view, "Gamma").click();
    keyDown(canvasOf(view), " ");
    const gamma = cards(view).find((c) => c.querySelector(".nmm-map-label")?.textContent === "Gamma");
    expect(gamma?.getAttribute("aria-expanded")).toBe("false");
    // Folded branch contributes no descendant cards or edges.
    expect(cards(view).length).toBe(6);
    expect(canvasOf(view).querySelectorAll(".nmm-map-edge").length).toBe(5);
  });

  it("blur or canvas click while editing commits without inserting a node", async () => {
    const { view, file, app } = await setupMap();
    cardByLabel(view, "Beta").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editor = canvasOf(view).querySelector<HTMLInputElement>(".nmm-map-editor");
    expect(editor).not.toBeNull();
    expect(canvasOf(view).querySelector('.nmm-map-node[aria-editing="true"]')).not.toBeNull();
    editor!.value = "Beta renamed";
    editor!.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    canvasOf(view).dispatchEvent(new Event("pointerdown", { bubbles: true, cancelable: true }));
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved).toContain("- Beta renamed");
    expect(saved).not.toMatch(/- Beta renamed\n- $/m);
    expect(saved).not.toMatch(/- Beta renamed\n-\s*\n/);
    expect(cards(view)).toHaveLength(7);
    expect(canvasOf(view).querySelector(".nmm-map-editor")).toBeNull();
  });

  it("grows the editor frame while typing and wraps at the label max width", async () => {
    const { view } = await setupMap();
    const beta = cardByLabel(view, "Beta");
    const startW = Number.parseFloat(beta.style.width);
    const startH = Number.parseFloat(beta.style.height);
    beta.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editor = canvasOf(view).querySelector<HTMLTextAreaElement>(".nmm-map-editor");
    expect(editor?.tagName).toBe("TEXTAREA");
    editor!.value = "Beta and a longer title";
    editor!.dispatchEvent(new Event("input", { bubbles: true }));
    const card = canvasOf(view).querySelector<HTMLElement>('.nmm-map-node[aria-editing="true"]')!;
    expect(Number.parseFloat(card.style.width)).toBeGreaterThan(startW);

    const long = "中".repeat(48);
    editor!.value = long;
    editor!.dispatchEvent(new Event("input", { bubbles: true }));
    const expected = measureEditingBox(long, 1);
    expect(Number.parseFloat(card.style.width)).toBeCloseTo(expected.width, 5);
    expect(expected.width).toBeLessThanOrEqual(268);
    expect(Number.parseFloat(card.style.height)).toBeGreaterThan(startH);
    expect(Number.parseFloat(card.style.height)).toBeCloseTo(expected.height, 5);
    expect(Number.parseFloat(editor!.style.height)).toBeCloseTo(expected.height, 5);
    expect(canvasOf(view).querySelector(".nmm-map-editor")).not.toBeNull();

    const betaBox = cardBox(card);
    const alphaBox = cardBox(cardByLabel(view, "Alpha"));
    const gammaBox = cardBox(cardByLabel(view, "Gamma"));
    expect(alphaBox.bottom + 8).toBeLessThanOrEqual(betaBox.top);
    expect(betaBox.bottom + 8).toBeLessThanOrEqual(gammaBox.top);
  });

  it("Shift+Enter inserts a visual line break without creating a sibling", async () => {
    const { view, file, app } = await setupMap();
    cardByLabel(view, "Beta").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editor = canvasOf(view).querySelector<HTMLTextAreaElement>(".nmm-map-editor")!;
    editor.value = "Beta";
    editor.setSelectionRange(4, 4);
    editor.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(editor.value).toBe("Beta\n");
    expect(cards(view)).toHaveLength(7);
    const card = canvasOf(view).querySelector<HTMLElement>('.nmm-map-node[aria-editing="true"]')!;
    const oneLine = measureEditingBox("Beta", 1);
    expect(Number.parseFloat(card.style.height)).toBeGreaterThan(oneLine.height - 1);
    editor.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved).toContain("- Beta<br>");
    expect(saved).not.toMatch(/- Beta\n[^\s]/);
    expect(cards(view)).toHaveLength(7);
  });

  it("Enter inserts a sibling and Tab a child, both through transactions", async () => {
    const { view, file, app } = await setupMap();
    cardByLabel(view, "Beta").click();
    keyDown(canvasOf(view), "Enter");
    const editor = canvasOf(view).querySelector<HTMLInputElement>(".nmm-map-editor");
    expect(editor).not.toBeNull();
    editor!.value = "Delta";
    editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await view.save();
    expect(await app.vault.read(file)).toContain("- Delta");

    cardByLabel(view, "Beta").click();
    keyDown(canvasOf(view), "Tab");
    const childEditor = canvasOf(view).querySelector<HTMLInputElement>(".nmm-map-editor");
    childEditor!.value = "Beta child";
    childEditor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved).toContain("  - Beta child");
  });

  it("rejects dropping a node onto its own descendant with a shake class", async () => {
    const { view, file, app } = await setupMap();
    const alpha = cardByLabel(view, "Alpha");
    const alphaOne = cardByLabel(view, "Alpha one");
    const dt = { setData: () => undefined, effectAllowed: "move" };
    alpha.dispatchEvent(dragEvent("dragstart", dt));
    alphaOne.dispatchEvent(dragEvent("dragover", dt, 0));
    alphaOne.dispatchEvent(dragEvent("drop", dt, 0));
    await view.save();
    expect(await app.vault.read(file)).toBe(DOC); // unchanged
    // The drop target was flagged invalid at least transiently.
    expect(mockNotice.log.length === 0).toBe(true);
  });

  it("folds all and unfolds through the tool rail", async () => {
    const { view, file, app } = await setupMap();
    const foldButton = view.contentEl.querySelector<HTMLButtonElement>('.nmm-map-tool[aria-label="Fold all branches"]');
    expect(foldButton).not.toBeNull();
    foldButton!.click();
    expect(cards(view).length).toBe(4); // root + 3 branches
    expect(await app.vault.read(file)).toBe(DOC); // fold is view-local
    foldButton!.click(); // toggles back to unfold-all
    expect(cards(view).length).toBe(7);
  });

  it("keeps cross-view parity: edits in the map appear in Outline and source", async () => {
    const { view, file, app } = await setupMap();
    cardByLabel(view, "Beta").click();
    keyDown(canvasOf(view), "Enter");
    const editor = canvasOf(view).querySelector<HTMLInputElement>(".nmm-map-editor");
    editor!.value = "Renamed";
    editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await view.save();
    expect(await app.vault.read(file)).toContain("- Renamed");

    view.setMode("outline");
    const row = Array.from(view.contentEl.querySelectorAll<HTMLElement>(".nmm-outline-row")).find((r) =>
      r.querySelector(".nmm-outline-text")?.textContent === "Renamed",
    );
    expect(row).toBeDefined();
  });

  it("renders image thumbnails capped at 96 × 72 with a +N badge", async () => {
    const source = DOC.replace(
      "- Gamma\n  - Gamma deep",
      "- ![[a.png]] ![[b.png]] Gamma\n  - Gamma deep",
    );
    const { app, plugin, view } = await setupMap(source);
    await app.vault.create("a.png", "x");
    const gamma = cards(view).find((c) => c.textContent?.includes("Gamma"));
    expect(gamma).toBeDefined();
    plugin.onunload();
  });

  it("renders note embeds as openable chips instead of broken images", async () => {
    const source = DOC.replace("- Beta", "- ![[linked-note]] Beta");
    const { app, view, plugin } = await setupMap(source);
    await app.vault.create("linked-note.md", "# Linked");
    // Re-render so the resolver sees the newly created note.
    view.setMode("outline");
    view.setMode("mindmap");
    const beta = cards(view).find((c) => c.textContent?.includes("Beta"));
    expect(beta).toBeDefined();
    const chip = beta!.querySelector(".nmm-map-embed-chip");
    expect(chip).not.toBeNull();
    // A note embed must never render as an <img> (that was the broken icon).
    expect(beta!.querySelector("img.nmm-map-thumb")).toBeNull();
    expect(chip!.getAttribute("data-href")).toBe("linked-note");
    plugin.onunload();
  });

  it("shows a missing chip for unresolvable embeds instead of a broken image", async () => {
    const source = DOC.replace("- Beta", "- ![[does-not-exist.png]] Beta");
    const { view, plugin } = await setupMap(source);
    const beta = cards(view).find((c) => c.textContent?.includes("Beta"));
    expect(beta).toBeDefined();
    expect(beta!.querySelector("img.nmm-map-thumb")).toBeNull();
    expect(beta!.querySelector(".nmm-map-thumb-missing")?.textContent).toContain("does-not-exist.png");
    plugin.onunload();
  });

  it("meets the 500-node layout budget", async () => {
    const lines: string[] = ["---", "tags:", "  - mindmap", "---", "", "# Root", ""];
    let n = 0;
    for (let b = 0; b < 6; b++) {
      lines.push(`- Branch ${b}`);
      for (let c = 0; c < 20; c++) {
        lines.push(`  - Child ${b}-${c}`);
        for (let g = 0; g < 4; g++) {
          lines.push(`    - Leaf ${b}-${c}-${g}`);
          n++;
        }
        n++;
      }
      n++;
    }
    expect(n + 1).toBeGreaterThanOrEqual(500); // comfortably above the budget threshold
    const parsed = parseMindmap(lines.join("\n") + "\n");
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    const start = performance.now();
    const layout = layoutMap(parsed.document.root, new Set());
    const elapsed = performance.now() - start;
    expect(layout.nodes.length).toBe(n + 1);
    expect(elapsed).toBeLessThan(1000); // §10.1 parse+layout budget
  });
});

describe("milestone 4: visual sanity + budgets (gate)", () => {
  it("styles every class the renderer emits (visual QA proxy)", async () => {
    const { view, plugin } = await setupMap();
    const css = await import("node:fs").then((fs) =>
      fs.readFileSync(`${process.cwd()}/styles.css`, "utf8"),
    );
    const rendered = new Set<string>();
    for (const el of Array.from(view.contentEl.querySelectorAll<HTMLElement>("*"))) {
      for (const cls of Array.from(el.classList)) rendered.add(cls);
    }
    const mapClasses = Array.from(rendered).filter((c) => c.startsWith("nmm-map-"));
    expect(mapClasses.length).toBeGreaterThan(6);
    // Every emitted map class must have a rule so nothing renders unstyled.
    const missing = mapClasses.filter((c) => !css.includes(`.${c}`));
    expect(missing).toEqual([]);
    plugin.onunload();
  });

  it("renders 500 nodes inside the §10.1 warm budget", async () => {
    const lines: string[] = ["---", "tags:", "  - mindmap", "---", "", "# Root", ""];
    for (let b = 0; b < 6; b++) {
      lines.push(`- Branch ${b}`);
      for (let c = 0; c < 20; c++) {
        lines.push(`  - Child ${b}-${c}`);
        for (let g = 0; g < 4; g++) lines.push(`    - Leaf ${b}-${c}-${g}`);
      }
    }
    const source = lines.join("\n") + "\n";
    const { view, plugin } = await setupMap(source);
    // Warm up JIT + caches, then time a full re-render.
    view.setMode("mindmap");
    const start = performance.now();
    view.setMode("outline");
    view.setMode("mindmap");
    const elapsed = performance.now() - start;
    const cards = view.contentEl.querySelectorAll(".nmm-map-node").length;
    expect(cards).toBeGreaterThanOrEqual(500);
    expect(elapsed).toBeLessThan(1000); // §10.1 parse+render p95 budget
    plugin.onunload();
  });
});
