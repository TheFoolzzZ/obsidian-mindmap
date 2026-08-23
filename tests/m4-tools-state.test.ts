/**
 * M4 additions: §6.2 tool rail (Select/Pan/Add child/Add sibling/Fold),
 * §6.3 zoom cluster with Undo/Redo and live percentage, and §6.1
 * view-state persistence (fold set + camera survive setState round-trips).
 */
import { beforeEach, describe, expect, it } from "vitest";
import { App, Notice, type WorkspaceLeaf } from "obsidian";
import NativeMindmapPlugin from "@/main";
import type { MindmapTextView } from "@/view/MindmapTextView";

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
  "- Beta",
  "",
].join("\n");

const mockNotice = Notice as unknown as { log: string[] };

async function setupMap(source = DOC) {
  const app = new App();
  const plugin = new NativeMindmapPlugin(app, MANIFEST);
  await plugin.onload();
  const leaf = (app.workspace as unknown as { newLeaf: () => WorkspaceLeaf }).newLeaf();
  app.workspace.setActiveLeaf(leaf);
  const file = (await app.vault.create("tools.md", source));
  await leaf.openFile(file);
  const view = leaf.view as unknown as MindmapTextView;
  view.setMode("mindmap");
  return { app, plugin, leaf, view, file };
}

function canvas(view: MindmapTextView): HTMLElement {
  return view.contentEl.querySelector(".nmm-map-canvas") as HTMLElement;
}

function cards(view: MindmapTextView): HTMLElement[] {
  return Array.from(canvas(view).querySelectorAll<HTMLElement>(".nmm-map-node"));
}

function railButton(view: MindmapTextView, label: string): HTMLButtonElement {
  const btn = view.contentEl.querySelector<HTMLButtonElement>(
    `.nmm-map-rail .nmm-map-tool[aria-label^="${label}"]`,
  );
  if (!btn) throw new Error(`rail button ${label} missing`);
  return btn;
}

function zoomButton(view: MindmapTextView, label: string): HTMLButtonElement {
  const btn = view.contentEl.querySelector<HTMLButtonElement>(
    `.nmm-map-zoom .nmm-map-tool[aria-label="${label}"]`,
  );
  if (!btn) throw new Error(`zoom button ${label} missing`);
  return btn;
}

beforeEach(() => {
  mockNotice.log = [];
});

describe("milestone 4: map tool rail (§6.2)", () => {
  it("offers all five v1 tools", async () => {
    const { view, plugin } = await setupMap();
    for (const label of ["Select tool", "Pan tool", "Add child", "Add sibling", "Fold all branches"]) {
      expect(view.contentEl.querySelector(`.nmm-map-rail .nmm-map-tool[aria-label^="${label}"]`)).not.toBeNull();
    }
    plugin.onunload();
  });

  it("switches between mutually exclusive Select and Pan modes", async () => {
    const { view, plugin } = await setupMap();
    const select = railButton(view, "Select tool");
    const pan = railButton(view, "Pan tool");
    expect(select.getAttribute("aria-pressed")).toBe("true");
    expect(pan.getAttribute("aria-pressed")).toBe("false");

    pan.click();
    expect(canvas(view).classList.contains("is-pan-mode")).toBe(true);
    expect(pan.getAttribute("aria-pressed")).toBe("true");
    expect(select.getAttribute("aria-pressed")).toBe("false");

    select.click();
    expect(canvas(view).classList.contains("is-pan-mode")).toBe(false);
    expect(select.getAttribute("aria-pressed")).toBe("true");
    plugin.onunload();
  });

  it("Add child / Add sibling insert through transactions and open the editor", async () => {
    const { view, file, app, plugin } = await setupMap();
    const beta = cards(view).find((c) => c.querySelector(".nmm-map-label")?.textContent === "Beta")!;
    beta.click();

    railButton(view, "Add child").click();
    let editor = canvas(view).querySelector<HTMLInputElement>(".nmm-map-editor");
    expect(editor).not.toBeNull();
    editor!.value = "Beta kid";
    editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await view.save();
    expect(await app.vault.read(file)).toContain("  - Beta kid");

    const alpha = cards(view).find((c) => c.querySelector(".nmm-map-label")?.textContent === "Alpha")!;
    alpha.click();
    railButton(view, "Add sibling").click();
    editor = canvas(view).querySelector<HTMLInputElement>(".nmm-map-editor");
    editor!.value = "Alpha sib";
    editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await view.save();
    expect(await app.vault.read(file)).toContain("- Alpha sib");
    plugin.onunload();
  });
});

describe("milestone 4: zoom cluster (§6.3)", () => {
  it("shows Undo/Redo plus Fit/out/percent/in and live percentage", async () => {
    const { view, plugin } = await setupMap();
    for (const label of ["Undo", "Redo", "Fit to view", "Zoom out", "Reset zoom to 100%", "Zoom in"]) {
      expect(zoomButton(view, label)).toBeDefined();
    }
    const pct = zoomButton(view, "Reset zoom to 100%");
    const before = pct.textContent;
    zoomButton(view, "Reset zoom to 100%").click();
    expect(pct.textContent).toBe("100%");
    zoomButton(view, "Zoom in").click();
    expect(pct.textContent).toBe("120%");
    zoomButton(view, "Zoom out").click();
    expect(pct.textContent).toBe("100%");
    void before;
    plugin.onunload();
  });

  it("Undo/Redo in the zoom cluster restore map edits", async () => {
    const { view, file, app, plugin } = await setupMap();
    const beta = cards(view).find((c) => c.querySelector(".nmm-map-label")?.textContent === "Beta")!;
    beta.click();
    canvas(view).dispatchEvent(new KeyboardEvent("keydown", { key: "F2", bubbles: true, cancelable: true }));
    const editor = canvas(view).querySelector<HTMLInputElement>(".nmm-map-editor");
    editor!.value = "Beta renamed";
    editor!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    await view.save();
    expect(await app.vault.read(file)).toContain("- Beta renamed");

    zoomButton(view, "Undo").click();
    await view.save();
    expect(await app.vault.read(file)).toContain("- Beta");
    zoomButton(view, "Redo").click();
    await view.save();
    expect(await app.vault.read(file)).toContain("- Beta renamed");
    plugin.onunload();
  });
});

describe("milestone 4: view-state persistence (§6.1)", () => {
  it("round-trips folded keys and camera through getState/setState", async () => {
    const { view, plugin } = await setupMap();
    // Fold Alpha and move the camera.
    const alpha = cards(view).find((c) => c.querySelector(".nmm-map-label")?.textContent === "Alpha")!;
    alpha.click();
    canvas(view).dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    expect(cards(view).length).toBe(3); // root + Alpha(folded) + Beta
    zoomButton(view, "Reset zoom to 100%").click();
    zoomButton(view, "Zoom in").click();

    const state = view.getState();
    expect(state.mode).toBe("mindmap");
    expect(state.foldedNodeKeys?.length).toBe(1);
    expect(state.transform?.zoom).toBeGreaterThan(1);

    // Simulate a workspace restore into a fresh view of the same file.
    const leaf2 = (view.app.workspace as unknown as { newLeaf: () => WorkspaceLeaf }).newLeaf();
    await leaf2.openFile(view.file!);
    const view2 = leaf2.view as unknown as MindmapTextView;
    view2.setMode("mindmap");
    await view2.setState(state); // applied immediately on a drawn map
    expect(cards(view2).length).toBe(3); // folds restored
    const pct2 = view2.contentEl.querySelector<HTMLButtonElement>(
      '.nmm-map-zoom .nmm-map-tool[aria-label="Reset zoom to 100%"]',
    );
    expect(pct2?.textContent).toBe(`${Math.round((state.transform?.zoom ?? 1) * 100)}%`);
    plugin.onunload();
  });

  it("persists outline folds under the same state shape", async () => {
    const { view, plugin } = await setupMap();
    view.setMode("outline");
    const tree = view.contentEl.querySelector(".nmm-outline") as HTMLElement;
    const alphaRow = Array.from(view.contentEl.querySelectorAll<HTMLElement>(".nmm-outline-row")).find(
      (r) => r.querySelector(".nmm-outline-text")?.textContent === "Alpha",
    )!;
    alphaRow.click(); // select before folding
    tree.dispatchEvent(new KeyboardEvent("keydown", { key: " ", bubbles: true, cancelable: true }));
    const state = view.getState();
    expect(state.mode).toBe("outline");
    expect(state.foldedNodeKeys?.length).toBe(1);
    expect(state.transform).toBeNull();
    plugin.onunload();
  });
});
