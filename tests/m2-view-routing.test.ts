/**
 * Milestone 2: routing and persistence integration tests (design spec §11.3).
 *
 * Runs the real plugin against a disposable in-memory Vault: tag routing,
 * delayed metadata cache, source-session bypass, tag removal, save
 * lifecycle, external changes, save failure, empty tagged files, template
 * creation, and "ordinary Markdown is unaffected".
 */
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  App,
  MarkdownView,
  Notice,
  TFile,
  View,
  type WorkspaceLeaf,
} from "obsidian";
import NativeMindmapPlugin from "@/main";
import { CANONICAL_TEMPLATE, MindmapTextView } from "@/view/MindmapTextView";
import { VIEW_TYPE_NATIVE_MINDMAP } from "@/shared/constants";
import { flattenTree } from "@/model/ephemeral-key";

const MANIFEST = { id: "native-mindmap", name: "Native Mindmap", version: "0.1.0", minAppVersion: "1.7.2", author: "test", description: "test" };

// -- Mock-only surfaces (typed bridges; runtime comes from tests/mocks/obsidian) --

interface MockWorkspaceExtras {
  newLeaf(): WorkspaceLeaf;
  saveRequests: unknown[];
}
interface MockMetadataCacheExtras {
  markPending(path: string): void;
  resolve(path: string): void;
}
interface MockPluginExtras {
  commands: { id: string; checkCallback?: (checking: boolean) => boolean | undefined }[];
}
interface MockMenuExtras {
  items: { title: string }[];
}
interface MockViewExtras {
  dirty: boolean;
}
const mockNotice = Notice as unknown as { log: string[] };

const TAGGED = [
  "---",
  "tags:",
  "  - mindmap",
  "---",
  "",
  "# Root",
  "",
  "- A",
  "  - A1",
  "- B",
  "",
].join("\n");

const UNTAGGED = "# Root\n\n- A\n- B\n";

describe("milestone 2: routing and persistence", () => {
  let app: App;
  let plugin: NativeMindmapPlugin;
  let leaf: WorkspaceLeaf;

  beforeEach(async () => {
    mockNotice.log = [];
    app = new App();
    plugin = new NativeMindmapPlugin(app, MANIFEST);
    await plugin.onload();
    leaf = (app.workspace as unknown as MockWorkspaceExtras).newLeaf();
    app.workspace.setActiveLeaf(leaf);
  });

  afterEach(() => {
    plugin.onunload();
  });

  const activeType = (): string => leaf.view?.getViewType() ?? "";
  const activeMindmapView = (): MindmapTextView => {
    const view = leaf.view;
    if (!(view instanceof MindmapTextView)) throw new Error(`expected mindmap view, got ${activeType()}`);
    return view;
  };

  async function openInLeaf(source: string, name = "note.md"): Promise<TFile> {
    const file = (await app.vault.create(`${name}`, source));
    await leaf.openFile(file);
    return file;
  }

  // -- Routing ------------------------------------------------------------------

  it("routes a tagged Markdown file to the visual view on open", async () => {
    await openInLeaf(TAGGED, "tagged.md");
    expect(activeType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);
    expect(activeMindmapView().getViewData()).toBe(TAGGED);
  });

  it("routes through the most-recent leaf when active focus lags file-open", async () => {
    const file = await app.vault.create("stale-active.md", TAGGED);
    const target = (app.workspace as unknown as MockWorkspaceExtras).newLeaf();

    app.workspace.setActiveLeaf(leaf);
    await target.setViewState({ type: "markdown", state: { file: file.path } });
    app.workspace.trigger("file-open", file);
    app.workspace.trigger("layout-change");

    expect(target.view?.getViewType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);
  });

  it("leaves untagged Markdown files untouched", async () => {
    await openInLeaf(UNTAGGED, "plain.md");
    expect(activeType()).toBe("markdown");
    expect(leaf.view instanceof MarkdownView).toBe(true);
  });

  it("waits for a delayed metadata cache before routing", async () => {
    const cache = app.metadataCache as unknown as MockMetadataCacheExtras;
    cache.markPending("slow.md");
    const file = (await app.vault.create("slow.md", TAGGED));
    await leaf.openFile(file);
    expect(activeType()).toBe("markdown");

    cache.resolve("slow.md");
    expect(activeType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);
  });

  it("hands the leaf back to Markdown when the trigger tag is removed", async () => {
    const file = await openInLeaf(TAGGED, "will-untag.md");
    expect(activeType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);

    const untagged = UNTAGGED.replace("# Root", "# Mindmap-free");
    await app.vault.modify(file, `---\ntags:\n  - other\n---\n\n${untagged}`);
    expect(activeType()).toBe("markdown");
  });

  it("does not re-route during an explicit source session until return", async () => {
    const file = await openInLeaf(TAGGED, "session.md");
    const view = activeMindmapView();

    await plugin.openMarkdownSource(view);
    expect(activeType()).toBe("markdown");

    // Reopening the same file in the same leaf must respect the bypass.
    await leaf.openFile(file);
    expect(activeType()).toBe("markdown");

    // "Return to visual view" clears the bypass and routes again.
    const context = (plugin as unknown as { activeSourceContext: () => { leaf: WorkspaceLeaf; file: TFile } | null }).activeSourceContext();
    expect(context).not.toBeNull();
    plugin.router.returnToVisual(context!.leaf, context!.file);
    await Promise.resolve();
    expect(activeType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);
  });

  it("exposes the visual-view command only for tagged source views", async () => {
    await openInLeaf(UNTAGGED, "cmd-plain.md");
    const openVisual = (plugin as unknown as MockPluginExtras).commands.find((c) => c.id === "open-visual-view");
    expect(openVisual?.checkCallback?.(true)).toBeFalsy();

    await openInLeaf(TAGGED, "cmd-tagged.md");
    expect(activeType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);
    expect(openVisual?.checkCallback?.(true)).toBeFalsy();

    await plugin.openMarkdownSource(activeMindmapView());
    expect(openVisual?.checkCallback?.(true)).toBe(true);
  });

  it("adds the file-menu item only for routable Markdown files", async () => {
    const { Menu } = await import("obsidian");
    const tagged = app.vault.create("menu-tagged.md", TAGGED);
    const plain = app.vault.create("menu-plain.md", UNTAGGED);

    const menu1 = new Menu();
    app.workspace.trigger("file-menu", menu1, tagged);
    expect((menu1 as unknown as MockMenuExtras).items.some((i) => i.title === "Open as visual mind map")).toBe(true);

    const menu2 = new Menu();
    app.workspace.trigger("file-menu", menu2, plain);
    expect((menu2 as unknown as MockMenuExtras).items.some((i) => i.title === "Open as visual mind map")).toBe(false);
  });

  // -- Persistence (§7.4) ---------------------------------------------------------

  it("persists accepted commands through requestSave and save", async () => {
    await openInLeaf(TAGGED, "persist.md");
    const view = activeMindmapView();
    const keyOf = (label: string): string => {
      const parsed = view.getParseResult();
      if (!parsed.ok) throw new Error("parse failed");
      return flattenTree(parsed.document.root).find((n) => n.labelRaw === label)!.ephemeralKey;
    };

    const ok = view.applyCommand({ type: "insertChild", nodeKey: keyOf("A"), labelRaw: "A-new" });
    expect(ok).toBe(true);
    expect(view.getViewData()).toContain("A-new");
    expect((view as unknown as MockViewExtras).dirty).toBe(true);
    expect((app.workspace as unknown as MockWorkspaceExtras).saveRequests.length).toBeGreaterThan(0);

    await view.save();
    expect(app.vault.read(view.file!)).toContain("A-new");
  });

  it("undo and redo through the view restore exact sources", async () => {
    await openInLeaf(TAGGED, "history.md");
    const view = activeMindmapView();
    const before = view.getViewData();
    const parsed = view.getParseResult();
    if (!parsed.ok) throw new Error("parse failed");
    const key = flattenTree(parsed.document.root).find((n) => n.labelRaw === "B")!.ephemeralKey;

    expect(view.applyCommand({ type: "rename", nodeKey: key, labelRaw: "Renamed" })).toBe(true);
    expect(view.getViewData()).toContain("Renamed");

    expect(view.undo()).toBe(true);
    expect(view.getViewData()).toBe(before);
    expect(view.redo()).toBe(true);
    expect(view.getViewData()).toContain("Renamed");
    expect(view.undo()).toBe(true);
    expect(view.getViewData()).toBe(before);
  });

  it("refreshes on external change while not dirty and shows a notice", async () => {
    const file = await openInLeaf(TAGGED, "external.md");
    const view = activeMindmapView();
    await view.save(); // clear dirty

    const changed = TAGGED.replace("- B", "- B edited externally");
    await app.vault.modify(file, changed);

    expect(view.getViewData()).toBe(changed);
    expect(mockNotice.log.some((m) => m.includes("File changed outside this view"))).toBe(true);
  });

  it("cancels an unfinished inline edit on external change", async () => {
    const file = await openInLeaf(TAGGED, "editing.md");
    const view = activeMindmapView();
    await view.save();
    view.beginActiveEdit();
    expect(view.isEditingActive()).toBe(true);

    await app.vault.modify(file, TAGGED.replace("- B", "- B external"));
    expect(view.isEditingActive()).toBe(false);
    expect(mockNotice.log.some((m) => m.includes("unfinished node edit was cancelled"))).toBe(true);
  });

  it("keeps data and history in memory on save failure with a retry banner", async () => {
    await openInLeaf(TAGGED, "failing.md");
    const view = activeMindmapView();
    const key = ((): string => {
      const parsed = view.getParseResult();
      if (!parsed.ok) throw new Error("parse failed");
      return parsed.document.root.children[0].ephemeralKey;
    })();

    view.applyCommand({ type: "rename", nodeKey: key, labelRaw: "Before failure" });
    (app.vault as unknown as { failNextModify: Error | null }).failNextModify = new Error("disk full");

    await expect(view.save()).rejects.toThrow("disk full");
    expect(view.hasSaveError()).toBe(true);
    expect(view.getViewData()).toContain("Before failure"); // data retained
    expect(view.canUndo).toBe(true); // history retained

    await view.save(); // retry succeeds
    expect(view.hasSaveError()).toBe(false);
    expect(app.vault.read(view.file!)).toContain("Before failure");
  });

  it("renders the diagnostic shell read-only for invalid documents", async () => {
    const invalid = "---\ntags: [mindmap]\n---\n\n# Root\n\n- A\n\n# Second\n";
    await openInLeaf(invalid, "invalid.md");
    // MULTIPLE_ROOTS blocks: routing still happens (tag present), diagnostics show.
    expect(activeType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);
    const view = activeMindmapView();
    expect(view.getParseResult().ok).toBe(false);
    expect(view.contentEl.textContent).toContain("MULTIPLE_ROOTS");
    expect(view.applyCommand({ type: "rename", nodeKey: "x", labelRaw: "y" })).toBe(false);
  });

  it("offers initialization for an empty tagged file and writes the template", async () => {
    await openInLeaf("---\ntags: [mindmap]\n---\n", "empty.md");
    const view = activeMindmapView();
    expect(view.contentEl.textContent).toContain("Initialize");

    await view.initializeEmptyFile();
    expect(view.getViewData()).toBe(CANONICAL_TEMPLATE);
    expect(view.getParseResult().ok).toBe(true);
    expect(app.vault.read(view.file!)).toBe(CANONICAL_TEMPLATE);
  });

  it("creates collision-safe mind map files and opens the visual view", async () => {
    const first = await plugin.createMindMap();
    expect(first?.path).toBe("Untitled mind map.md");
    expect(app.vault.read(first!)).toBe(CANONICAL_TEMPLATE);
    expect(activeType()).toBe(VIEW_TYPE_NATIVE_MINDMAP);

    const second = await plugin.createMindMap();
    expect(second?.path).toBe("Untitled mind map 1.md");
  });

  it("warns above the node threshold without blocking", async () => {
    const lines: string[] = [];
    for (let i = 0; i < 520; i++) lines.push(`  - Node ${i}`);
    const big = `---\ntags: [mindmap]\n---\n\n# Root\n\n- Trunk\n${lines.join("\n")}\n`;
    await openInLeaf(big, "big.md");
    const view = activeMindmapView();
    expect(view.nodeCount).toBeGreaterThan(500);
    expect(view.contentEl.textContent).toContain("Large document");
    expect(view.getParseResult().ok).toBe(true);
  });

  it("restores mode from workspace view state", async () => {
    await openInLeaf(TAGGED, "state.md");
    const view = activeMindmapView();
    await view.setState({ mode: "mindmap" });
    expect(view.mode).toBe("mindmap");
    expect(leaf.getViewState().state?.mode).toBe("mindmap");
  });

  it("stops routing and listening after unload", async () => {
    plugin.onunload();
    const file = await app.vault.create("after-unload.md", TAGGED);
    await leaf.openFile(file);
    expect(activeType()).toBe("markdown");

    const menu = new (await import("obsidian")).Menu();
    app.workspace.trigger("file-menu", menu, file);
    expect((menu as unknown as MockMenuExtras).items.length).toBe(0);
  });

  it("loads the file through setState alone (real-Obsidian lifecycle)", async () => {
    // Regression: TextFileView.setState owns file loading; skipping the
    // super call leaves the view empty (title without filename, blank body).
    const file = await app.vault.create("state-loads.md", TAGGED);
    const leaf = (app.workspace as unknown as { newLeaf(): WorkspaceLeaf }).newLeaf();
    const registry = (app.workspace as unknown as {
      viewRegistry: Map<string, (leaf: WorkspaceLeaf) => View>;
    }).viewRegistry;
    const view = registry.get(VIEW_TYPE_NATIVE_MINDMAP)!(leaf) as unknown as MindmapTextView;
    leaf.view = view;
    // Obsidian 1.13 initializes TextFileView.data to null until the file
    // load path calls setViewData, despite the public d.ts declaring string.
    (view as unknown as { data: string | null }).data = null;
    expect(() => view.load()).not.toThrow();
    expect(view.file).toBeNull();
    await view.setState({ file: file.path });
    expect(view.file?.path).toBe(file.path);
    expect(view.getViewData()).toBe(TAGGED);
    expect(view.getDisplayText()).toContain("state-loads");
  });
});
