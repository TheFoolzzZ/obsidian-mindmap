/**
 * Milestone 3 acceptance: editable Outline (design spec §11.3, M3 gate).
 *
 * P0 journeys over the real view + mock Obsidian: semantic DOM, keyboard
 * model, inline editing, drag reorder/reparent, wiki links and embeds.
 * Every accepted edit must persist through requestSave and produce byte-
 * preserving source transactions (verified against the vault contents).
 */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App, Notice, TFile, type WorkspaceLeaf } from "obsidian";

const mockNotice = Notice as unknown as { log: string[] };
import NativeMindmapPlugin from "@/main";
import { VIEW_TYPE_NATIVE_MINDMAP } from "@/shared/constants";
import { anchoredScroll, wheelZoomFactor } from "@/shared/camera";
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
  "- Gamma",
  "",
].join("\n");

interface Harness {
  app: App;
  plugin: NativeMindmapPlugin;
  leaf: WorkspaceLeaf;
  view: MindmapTextView;
  file: TFile;
}

async function setup(source = DOC, path = "map.md"): Promise<Harness> {
  const app = new App();
  const plugin = new NativeMindmapPlugin(app, MANIFEST);
  await plugin.onload();
  const leaf = (app.workspace as unknown as { newLeaf: () => WorkspaceLeaf }).newLeaf();
  app.workspace.setActiveLeaf(leaf);
  const file = (await app.vault.create(path, source));
  await leaf.openFile(file);
  const view = leaf.view as unknown as MindmapTextView;
  return { app, plugin, leaf, view, file };
}

/** Mock-only workspace extras (typed bridge, mirrors M2 tests). */
function mockWorkspace(app: App): { saveRequests: unknown[] } {
  return app.workspace as unknown as { saveRequests: unknown[] };
}

function tree(view: MindmapTextView): HTMLElement {
  const el = view.contentEl.querySelector(".nmm-outline");
  if (!el) throw new Error("outline tree not rendered");
  return el as HTMLElement;
}

function rows(view: MindmapTextView): HTMLElement[] {
  return Array.from(tree(view).querySelectorAll<HTMLElement>(".nmm-outline-row"));
}

function keyDown(target: Element, key: string, opts?: KeyboardEventInit): void {
  target.dispatchEvent(
    new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...opts }),
  );
}

function rowByLabel(view: MindmapTextView, label: string): HTMLElement {
  const row = rows(view).find((r) => {
    const labelEl = r.querySelector(".nmm-outline-label");
    // Compare against the first text segment only (links/images excluded).
    const firstText = labelEl?.querySelector(".nmm-outline-text");
    return firstText ? firstText.textContent === label : labelEl?.textContent === label;
  });
  if (!row) throw new Error(`row with label ${label} not found`);
  return row;
}

/** jsdom lacks DragEvent/DataTransfer; emulate with a plain object. */
function dragEvent(type: string, dataTransfer: unknown, clientY = 0): Event {
  const event = new MouseEvent(type, { bubbles: true, cancelable: true, clientY });
  Object.defineProperty(event, "dataTransfer", { value: dataTransfer });
  return event;
}

function fakeDataTransfer(): { setData(): void; effectAllowed: string } {
  return { setData: () => undefined, effectAllowed: "move" };
}

/** jsdom rects are all zero; give the row a deterministic 40px box. */
function stubRect(el: HTMLElement, top = 0, height = 40): void {
  vi.spyOn(el, "getBoundingClientRect").mockReturnValue({
    top,
    bottom: top + height,
    height,
    left: 0,
    right: 100,
    width: 100,
    x: 0,
    y: top,
    toJSON: () => ({}),
  });
}

beforeEach(() => {
  mockNotice.log = [];
});

describe("milestone 3: editable outline", () => {
  it("renders a semantic tree with aria levels and fold semantics", async () => {
    const { view } = await setup();
    const t = tree(view);
    expect(t.getAttribute("role")).toBe("tree");
    expect(t.querySelectorAll('[role="treeitem"]').length).toBe(5);
    expect(rows(view).map((r) => r.getAttribute("aria-level"))).toEqual(["1", "2", "3", "2", "2"]);
    expect(rowByLabel(view, "Alpha").getAttribute("aria-expanded")).toBe("true");
    expect(rowByLabel(view, "Beta").getAttribute("aria-expanded")).toBe("false");
  });

  it("selects rows on click with a roving tabindex", async () => {
    const { view } = await setup();
    const beta = rowByLabel(view, "Beta");
    beta.click();
    const fresh = rowByLabel(view, "Beta");
    expect(fresh.hasClass("is-selected")).toBe(true);
    expect(fresh.getAttribute("tabindex")).toBe("0");
    expect(rowByLabel(view, "Alpha").getAttribute("tabindex")).toBe("-1");
  });

  it("navigates with arrows and folds with left/right (§8.2)", async () => {
    const { view } = await setup();
    const root = rowByLabel(view, "Root");
    root.click();
    const press = (k: string): void => keyDown(tree(view), k); // re-query: fold rebuilds DOM
    press("ArrowDown");
    expect(document.activeElement).toBe(rowByLabel(view, "Alpha"));
    press("ArrowRight");
    expect(document.activeElement).toBe(rowByLabel(view, "Alpha one"));
    press("ArrowLeft"); // selects parent Alpha
    expect(document.activeElement).toBe(rowByLabel(view, "Alpha"));
    press("ArrowLeft"); // folds Alpha
    expect(rowByLabel(view, "Alpha").getAttribute("aria-expanded")).toBe("false");
    expect(rows(view).some((r) => r.textContent?.includes("Alpha one"))).toBe(false);
    press("ArrowRight"); // unfolds
    expect(rowByLabel(view, "Alpha").getAttribute("aria-expanded")).toBe("true");
    expect(rows(view).some((r) => r.textContent?.includes("Alpha one"))).toBe(true);
  });

  it("Enter on a branch inserts and edits a sibling; commit renames via transaction", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Enter");
    const editor = tree(view).querySelector<HTMLInputElement>(".nmm-outline-editor");
    expect(editor).not.toBeNull();
    expect(tree(view).querySelector('.nmm-outline-row[aria-editing="true"]')).not.toBeNull();
    editor!.value = "Delta";
    editor!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }),
    );
    await view.save();
    const saved = (await app.vault.read(file));
    expect(saved).toContain("- Delta");
    expect(saved.indexOf("- Beta")).toBeLessThan(saved.indexOf("- Delta"));
    expect(view.getViewData()).toBe(saved);
    expect(mockWorkspace(app).saveRequests.length).toBeGreaterThan(0);
  });

  it("Escape cancels an edit without touching the source", async () => {
    const { view, file, app } = await setup();
    const alpha = rowByLabel(view, "Alpha");
    alpha.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editor = tree(view).querySelector<HTMLInputElement>(".nmm-outline-editor");
    editor!.value = "Changed";
    editor!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
    expect((await app.vault.read(file))).toBe(DOC);
    expect(rows(view).some((r) => r.textContent?.includes("Changed"))).toBe(false);
  });

  it("does not copy one node's label onto the next when switching edit targets", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Alpha").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    expect(tree(view).querySelector(".nmm-outline-editor")).not.toBeNull();

    rowByLabel(view, "Beta").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editors = Array.from(tree(view).querySelectorAll<HTMLInputElement>(".nmm-outline-editor"));
    for (const editor of editors) {
      editor.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    }
    await view.save();

    const saved = await app.vault.read(file);
    expect(saved).toContain("- Alpha");
    expect(saved).toContain("- Beta");
    expect(saved).not.toMatch(/- Alpha\n {2}- Alpha one\n {2}- Alpha two\n- Alpha/);
    expect(rowByLabel(view, "Beta").querySelector(".nmm-outline-text")?.textContent).toBe("Beta");
    expect(rowByLabel(view, "Alpha").querySelector(".nmm-outline-text")?.textContent).toBe("Alpha");
  });

  it("keeps the next node intact after renaming one label then switching edit", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Alpha").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const first = tree(view).querySelector<HTMLInputElement>(".nmm-outline-editor");
    first!.value = "Alpha renamed";
    rowByLabel(view, "Beta").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    for (const editor of Array.from(tree(view).querySelectorAll<HTMLInputElement>(".nmm-outline-editor"))) {
      editor.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    }
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved).toContain("- Alpha renamed");
    expect(saved).toContain("- Beta");
    expect(saved).not.toContain("- Alpha renamed\n  - Alpha one\n- Alpha renamed");
  });

  it("hugs each outline label and grows the editor frame with typed text", async () => {
    const { view } = await setup();
    rowByLabel(view, "Beta").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editor = tree(view).querySelector<HTMLTextAreaElement>(".nmm-outline-editor");
    expect(editor?.tagName).toBe("TEXTAREA");
    const startW = Number.parseFloat(editor!.style.width);
    const startH = Number.parseFloat(editor!.style.height);
    editor!.value = "Beta and a much longer title";
    editor!.dispatchEvent(new Event("input", { bubbles: true }));
    const longW = Number.parseFloat(editor!.style.width);
    expect(longW).toBeGreaterThan(startW);

    editor!.value = "A\nB";
    editor!.dispatchEvent(new Event("input", { bubbles: true }));
    expect(Number.parseFloat(editor!.style.height)).toBeGreaterThan(startH);
    expect(Number.parseFloat(editor!.style.width)).toBeLessThan(longW);

    editor!.value = "A";
    editor!.dispatchEvent(new Event("input", { bubbles: true }));
    expect(Number.parseFloat(editor!.style.height)).toBeLessThanOrEqual(startH + 2);
  });

  it("wraps a long outline label in the remaining column instead of stretching the row", async () => {
    const { view } = await setup();
    rowByLabel(view, "Beta").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const label = tree(view).querySelector<HTMLElement>(
      '.nmm-outline-row[aria-editing="true"] > .nmm-outline-row-main > .nmm-outline-label',
    )!;
    const editor = tree(view).querySelector<HTMLTextAreaElement>(".nmm-outline-editor")!;
    editor.value = `中文 ${"sdasdasd".repeat(24)}`;
    editor.dispatchEvent(new Event("input", { bubbles: true }));
    expect(label.style.width).toBe("");
    expect(Number.parseFloat(editor.style.width)).toBeLessThanOrEqual(640);
    expect(Number.parseFloat(editor.style.height)).toBeGreaterThan(22);
  });

  it("Shift+Enter in the outline editor writes a same-line <br>", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Beta").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editor = tree(view).querySelector<HTMLTextAreaElement>(".nmm-outline-editor")!;
    editor.value = "Beta";
    editor.setSelectionRange(4, 4);
    editor.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Enter", shiftKey: true, bubbles: true, cancelable: true }),
    );
    expect(editor.value).toBe("Beta\n");
    editor.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved).toContain("- Beta<br>");
    expect(saved).not.toMatch(/- Beta\n[^\s-]/);
    expect(tree(view).querySelector(".nmm-outline-editor")).toBeNull();
  });

  it("Tab inserts a child and Shift+Tab does not outdent", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Tab");
    await view.save();
    const afterTab = await app.vault.read(file);
    expect(afterTab).toMatch(/- Beta\s+- /);
    expect(tree(view).querySelector(".nmm-outline-editor")).not.toBeNull();

    const { view: fresh, file: file2, app: app2 } = await setup();
    rowByLabel(fresh, "Gamma").click();
    keyDown(tree(fresh), "Tab", { shiftKey: true });
    await fresh.save();
    expect(await app2.vault.read(file2)).toBe(DOC);
  });

  it("Tab inserts a grandchild under a tab-indented node", async () => {
    const source = [
      "---",
      "tags:",
      "  - mindmap",
      "---",
      "",
      "# Root",
      "",
      "- Parent",
      "\t- Child",
      "",
    ].join("\n");

    const { app, file, view } = await setup(source, "tab-indented.md");
    rowByLabel(view, "Child").click();
    keyDown(tree(view), "Tab");

    expect(mockNotice.log).not.toContain(
      "The edited document no longer parses as a mind map.",
    );
    expect(tree(view).querySelector(".nmm-outline-editor")).not.toBeNull();
    await view.save();
    expect(await app.vault.read(file)).toContain("\t- Child\n\n\t  - \n");
  });

  it("Backspace removes the empty child created by Tab", async () => {
    const { app, file, view } = await setup();
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Tab");
    const editor = tree(view).querySelector<HTMLTextAreaElement>(".nmm-outline-editor");
    expect(editor).not.toBeNull();

    editor!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Backspace", bubbles: true, cancelable: true }),
    );
    await view.save();

    expect(await app.vault.read(file)).toBe(DOC);
    expect(tree(view).querySelector(".nmm-outline-editor")).toBeNull();
  });

  it("Tab while editing commits then inserts a child", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Enter");
    const editor = tree(view).querySelector<HTMLInputElement>(".nmm-outline-editor");
    expect(editor).not.toBeNull();
    editor!.value = "Delta";
    editor!.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true }),
    );
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved).toContain("- Delta");
    expect(saved).toMatch(/- Delta\s+- /);
  });

  it("Outline Tab child appears in Mind map after switching modes", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Tab");
    const editor = tree(view).querySelector<HTMLInputElement>(".nmm-outline-editor");
    expect(editor).not.toBeNull();
    editor!.value = "Beta child";
    editor!.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
    await view.save();
    expect(await app.vault.read(file)).toMatch(/- Beta\s+- Beta child/);

    view.setMode("mindmap");
    const card = Array.from(view.contentEl.querySelectorAll<HTMLElement>(".nmm-map-node")).find(
      (node) => node.querySelector(".nmm-map-label")?.textContent === "Beta child",
    );
    expect(card).toBeDefined();
    expect(card?.className).toMatch(/nmm-map-depth-2/);
  });

  it("Backspace deletes a childless node and confirms before a subtree", async () => {
    const { view, file, app } = await setup();
    const confirmCalls: (string | undefined)[] = [];
    const realConfirm = window.confirm.bind(window);
    window.confirm = (message?: string) => {
      confirmCalls.push(message);
      return false;
    };
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Backspace");
    expect(confirmCalls.length).toBe(0); // childless: immediate delete
    await view.save();
    expect((await app.vault.read(file))).not.toContain("- Beta");

    rowByLabel(view, "Alpha").click();
    keyDown(tree(view), "Backspace");
    expect(confirmCalls.length).toBe(1);
    expect(confirmCalls[0]).toContain("Alpha");
    await view.save();
    expect((await app.vault.read(file))).toContain("- Alpha");
    window.confirm = realConfirm;
  });

  it("undo and redo restore exact sources after outline edits", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Backspace");
    await view.save();
    expect((await app.vault.read(file))).not.toContain("- Beta");
    expect(view.undo()).toBe(true);
    await view.save();
    expect((await app.vault.read(file))).toBe(DOC);
    expect(view.redo()).toBe(true);
    await view.save();
    expect((await app.vault.read(file))).not.toContain("- Beta");
  });

  it("Mod+Z and Mod+Shift+Z undo and redo outline edits", async () => {
    const { view, file, app } = await setup();
    rowByLabel(view, "Beta").click();
    keyDown(tree(view), "Backspace");
    await view.save();
    expect((await app.vault.read(file))).not.toContain("- Beta");

    keyDown(tree(view), "z", { metaKey: true });
    await view.save();
    expect((await app.vault.read(file))).toBe(DOC);

    keyDown(tree(view), "z", { metaKey: true, shiftKey: true });
    await view.save();
    expect((await app.vault.read(file))).not.toContain("- Beta");
  });

  function rowMain(row: HTMLElement): HTMLElement {
    const main = row.querySelector<HTMLElement>(".nmm-outline-row-main");
    if (!main) throw new Error("label row missing");
    return main;
  }

  it("drag reorders a node as the next sibling of the drop target", async () => {
    const { view, file, app } = await setup();
    const gamma = rowByLabel(view, "Gamma");
    const alpha = rowByLabel(view, "Alpha");
    stubRect(rowMain(alpha));
    const dt = fakeDataTransfer();
    rowMain(gamma).dispatchEvent(dragEvent("dragstart", dt));
    rowMain(alpha).dispatchEvent(dragEvent("dragover", dt, 39)); // bottom quarter → after
    expect(rowMain(rowByLabel(view, "Alpha")).hasClass("is-drop-after")).toBe(true);
    expect(tree(view).querySelector(".nmm-outline-drop-line")?.getAttribute("data-zone")).toBe(
      "after",
    );
    rowMain(alpha).dispatchEvent(dragEvent("drop", dt, 39));
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved.indexOf("- Gamma")).toBeGreaterThan(saved.indexOf("- Alpha"));
    expect(saved).toContain("- Alpha one");
  });

  it("dragging onto the middle of a label row reparents as last child", async () => {
    const { view, file, app } = await setup();
    const beta = rowByLabel(view, "Beta");
    const alpha = rowByLabel(view, "Alpha");
    stubRect(rowMain(alpha));
    const dt = fakeDataTransfer();
    rowMain(beta).dispatchEvent(dragEvent("dragstart", dt));
    rowMain(alpha).dispatchEvent(dragEvent("drop", dt, 20)); // middle → child zone
    await view.save();
    const saved = await app.vault.read(file);
    expect(saved).toContain("  - Beta");
    expect(saved.indexOf("  - Alpha one")).toBeLessThan(saved.indexOf("  - Beta"));
  });

  it("does not make the root draggable and has no Add child row action", async () => {
    const { view } = await setup();
    const root = rowByLabel(view, "Root");
    expect(rowMain(root).querySelector(".nmm-outline-drag")).toBeNull();
    expect(root.getAttribute("draggable")).not.toBe("true");
    expect(tree(view).textContent ?? "").not.toContain("Add child");
    expect(tree(view).querySelector(".nmm-outline-action")).toBeNull();
  });

  it("renders wikilinks as internal links and opens them via the workspace", async () => {
    const source = DOC.replace("- Beta", "- [[Notes/Beta Note|beta link]]");
    const { app, plugin, view } = await setup(source);
    await app.vault.create("Notes/Beta Note.md", "# Beta");
    view.setViewData(source, true); // re-resolve now that the dest exists
    const link = tree(view).querySelector<HTMLAnchorElement>(".nmm-outline-link");
    expect(link).not.toBeNull();
    expect(link!.textContent).toBe("beta link");
    link!.click();
    const calls = (app.workspace as unknown as {
      openLinkTextCalls: { linktext: string; sourcePath: string }[];
    }).openLinkTextCalls;
    expect(calls.at(-1)?.linktext).toBe("Notes/Beta Note");
    expect(calls.at(-1)?.sourcePath).toBe("map.md");
    plugin.onunload();
  });

  it("shows missing-embed state and image previews for direct embeds", async () => {
    const source = DOC.replace("- Gamma", "- ![[chart.png|320]] and ![[missing.png]]");
    const { app, plugin, view } = await setup(source);
    await app.vault.create("attachments/chart.png", "binary");
    view.setViewData(source, true);
    const img = tree(view).querySelector<HTMLImageElement>(".nmm-outline-image");
    expect(img).not.toBeNull();
    expect(img!.getAttribute("src")).toBe("app://mock/attachments/chart.png");
    expect(img!.getAttribute("width")).toBe("320");
    const missing = tree(view).querySelector(".nmm-outline-embed-missing");
    expect(missing).not.toBeNull();
    expect(missing!.textContent).toContain("missing.png");
    plugin.onunload();
  });

  it("queries note suggestions after typing [[ in the label editor", async () => {
    const { app, plugin, view } = await setup();
    await app.vault.create("Ideas.md", "# Ideas");
    const suggestCtor = (await import("obsidian")).AbstractInputSuggest as unknown as {
      queryLog: string[];
    };
    suggestCtor.queryLog.length = 0;
    rowByLabel(view, "Alpha").dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    const editor = tree(view).querySelector<HTMLInputElement>(".nmm-outline-editor");
    editor!.value = "See [[Ide";
    editor!.dispatchEvent(new Event("input", { bubbles: true }));
    expect(suggestCtor.queryLog.at(-1)).toBe("Ide");
    plugin.onunload();
  });

  it("fold state is view-local: folding never changes the file bytes", async () => {
    const { view, file, app } = await setup();
    const alpha = rowByLabel(view, "Alpha");
    const chevron = alpha.querySelector<HTMLElement>(".nmm-outline-chevron");
    expect(chevron?.getAttribute("data-icon")).toBeNull();
    chevron!.click();
    expect(rowByLabel(view, "Alpha").getAttribute("aria-expanded")).toBe("false");
    expect((await app.vault.read(file))).toBe(DOC);
    expect(mockWorkspace(app).saveRequests.length).toBe(0);
  });

  it("keeps the mode switch functional between outline and map states", async () => {
    const { plugin, view, leaf } = await setup();
    expect(view.contentEl.querySelector(".native-mindmap-toolbar")).toBeNull();
    expect(view.containerEl.querySelector(".nmm-header-chrome")).toBeNull();
    expect(view.contentEl.querySelector(".nmm-float-mode")).not.toBeNull();
    expect(
      view.contentEl.querySelector('.nmm-float-mode [aria-label="Open Markdown source"]'),
    ).not.toBeNull();
    expect(leaf.view?.getViewType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);
    const switcher = view.contentEl.querySelector<HTMLButtonElement>(
      '.native-mindmap-mode-switch button[data-mode="mindmap"]',
    );
    expect(switcher).not.toBeNull();
    switcher!.click();
    expect(view.getState()).toMatchObject({ mode: "mindmap" });
    plugin.onunload();
  });

  it("zooms the whole outline without writing the file or the map camera", async () => {
    const { view, file, app } = await setup();
    const plus = view.contentEl.querySelector<HTMLButtonElement>(
      '.nmm-map-zoom .nmm-map-tool[aria-label="Zoom in"]',
    );
    expect(plus).not.toBeNull();
    plus!.click();
    const stage = view.contentEl.querySelector<HTMLElement>(".native-mindmap-outline-stage");
    expect(tree(view).style.transform).toBe("scale(1.2)");
    expect(tree(view).style.width).not.toBe("1px");
    expect(view.contentEl.querySelector(".nmm-map-zoom-pct")?.textContent).toBe("120%");
    expect(view.getState().outlineZoom).toBe(1.2);
    expect(view.getState().transform).toBeNull();
    expect(await app.vault.read(file)).toBe(DOC);
    expect(stage?.querySelector(".nmm-outline-world")).not.toBeNull();
    expect(rowByLabel(view, "Alpha")).toBeTruthy();

    view.contentEl.querySelector<HTMLButtonElement>(
      '.nmm-map-zoom .nmm-map-tool[aria-label="Reset zoom to 100%"]',
    )!.click();
    expect(tree(view).style.transform).toBe("scale(1)");
  });

  it("anchors zoom scroll to the pointer instead of the viewport center", () => {
    // Content point 250 stays under viewport-local pointer 50 after 2× scale.
    expect(anchoredScroll(200, 50, 2)).toBe(450);
    expect(wheelZoomFactor(-40)).toBeGreaterThan(1);
    expect(wheelZoomFactor(40)).toBeLessThan(1);
  });
});
