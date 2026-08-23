/**
 * Native Mindmap plugin entry. Normative sources:
 * - design spec §6 (routing/commands), §7 (architecture), §11 (delivery)
 * - markdown-contract §7 (history semantics)
 *
 * The plugin registers a `TextFileView` without claiming the `.md`
 * extension; ordinary Markdown remains untouched (FR-002).
 */
import {
  MarkdownView,
  Menu,
  Notice,
  Plugin,
  TAbstractFile,
  TFile,
  type EventRef,
  type WorkspaceLeaf,
} from "obsidian";
import { VIEW_TYPE_NATIVE_MINDMAP } from "@/shared/constants";
import { MindmapRouter } from "@/routing/router";
import { SourceSessions } from "@/routing/source-sessions";
import { CANONICAL_TEMPLATE, MindmapTextView } from "@/view/MindmapTextView";
import { DEFAULT_SETTINGS, type MindmapSettings } from "@/settings/types";
import { MindmapSettingTab } from "@/settings/tab";

const CREATE_BASE = "Untitled mind map";

export default class NativeMindmapPlugin extends Plugin {
  settings: MindmapSettings = DEFAULT_SETTINGS;
  private sessions = new SourceSessions();
  /** Routing facade; public for integration tests and commands. */
  router!: MindmapRouter;
  private eventRefs: EventRef[] = [];

  async onload(): Promise<void> {
    const stored = (await this.loadData()) as Partial<MindmapSettings> | null;
    this.settings = { ...DEFAULT_SETTINGS, ...(stored ?? {}) };
    this.router = new MindmapRouter(this.app, this.sessions);

    this.registerView(VIEW_TYPE_NATIVE_MINDMAP, (leaf) => {
      const view = new MindmapTextView(leaf, () => this.settings);
      view.setOpenSourceHandler(() => void this.openMarkdownSource(view));
      return view;
    });

    // Routing (§6.1): react to opens and metadata; never claim extensions.
    this.trackEvent(
      this.app.workspace.on("file-open", (file: TFile | null) => {
        this.router.handleFileOpen(file);
      }),
    );
    this.trackEvent(
      this.app.workspace.on("layout-change", () => {
        this.router.handleLayoutChange();
      }),
    );
    this.trackEvent(
      this.app.metadataCache.on("changed", (file: TFile) => {
        this.router.handleMetadataChanged(file);
      }),
    );
    this.trackEvent(
      this.app.workspace.on("file-menu", (menu: Menu, file: TAbstractFile) => {
        this.onFileMenu(menu, file);
      }),
    );

    this.addCommand({
      id: "create-mind-map",
      name: "Create new mind map",
      callback: () => void this.createMindMap(),
    });

    this.addCommand({
      id: "open-visual-view",
      name: "Open current file as visual view",
      checkCallback: (checking: boolean) => {
        const context = this.activeSourceContext();
        if (!context) return false;
        if (!checking) this.router.returnToVisual(context.leaf, context.file);
        return true;
      },
    });

    this.addCommand({
      id: "switch-outline",
      name: "Switch to outline",
      checkCallback: (checking: boolean) => {
        const view = this.activeMindmapView();
        if (!view) return false;
        if (!checking) view.setMode("outline");
        return true;
      },
    });

    this.addCommand({
      id: "switch-mind-map",
      name: "Switch to mind map",
      checkCallback: (checking: boolean) => {
        const view = this.activeMindmapView();
        if (!view) return false;
        if (!checking) view.setMode("mindmap");
        return true;
      },
    });

    this.addCommand({
      id: "open-markdown-source",
      name: "Open Markdown source",
      checkCallback: (checking: boolean) => {
        const view = this.activeMindmapView();
        if (!view || !view.file) return false;
        if (!checking) void this.openMarkdownSource(view);
        return true;
      },
    });

    this.addCommand({
      id: "undo",
      name: "Undo visual edit",
      checkCallback: (checking: boolean) => {
        const view = this.activeMindmapView();
        if (!view || !view.canUndo) return false;
        if (!checking) view.undo();
        return true;
      },
    });

    this.addCommand({
      id: "redo",
      name: "Redo visual edit",
      checkCallback: (checking: boolean) => {
        const view = this.activeMindmapView();
        if (!view || !view.canRedo) return false;
        if (!checking) view.redo();
        return true;
      },
    });

    this.addSettingTab(new MindmapSettingTab(this.app, this));
  }

  onunload(): void {
    this.router?.dispose();
    for (const ref of this.eventRefs) {
      this.app.workspace.offref(ref);
      this.app.metadataCache.offref(ref);
    }
    this.eventRefs = [];
    this.sessions.reset();
  }

  private trackEvent(ref: EventRef): void {
    this.eventRefs.push(ref);
    this.registerEvent(ref);
  }

  async saveSettings(): Promise<void> {
    await this.saveData({ ...this.settings });
  }

  // -- Command implementations ------------------------------------------------

  /** Creates a collision-safe tagged template and opens it (§6.2). */
  async createMindMap(folder?: string): Promise<TFile | null> {
    const base = folder ? `${folder}/${CREATE_BASE}` : CREATE_BASE;
    let path = `${base}.md`;
    for (let index = 1; this.app.vault.getAbstractFileByPath(path) !== null; index++) {
      path = `${base} ${index}.md`;
    }
    const file = await this.app.vault.create(path, CANONICAL_TEMPLATE);
    const leaf = this.app.workspace.getLeaf();
    if (!leaf) {
      new Notice("No workspace leaf available to open the new mind map.");
      return file;
    }
    await leaf.openFile(file, { state: { type: VIEW_TYPE_NATIVE_MINDMAP } });
    return file;
  }

  /** Flushes, records the source-session bypass, switches to Markdown (§6.2). */
  async openMarkdownSource(view: MindmapTextView): Promise<void> {
    const leaf = view.leaf;
    const file = view.file;
    if (!file) return;
    await view.flushBeforeSourceSwitch();
    this.sessions.record(leaf, file.path);
    await leaf.openFile(file, { state: { mode: "source" } });
  }

  private activeMindmapView(): MindmapTextView | null {
    return this.app.workspace.getActiveViewOfType(MindmapTextView);
  }

  /**
   * Context for "Return to visual view": the active Markdown source view of
   * a file that carries the trigger tag (§6.2).
   */
  private activeSourceContext(): { leaf: WorkspaceLeaf; file: TFile } | null {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const file = view?.file;
    if (!view || !file) return null;
    if (!this.router.isRoutable(file)) return null;
    return { leaf: view.leaf, file };
  }

  private onFileMenu(menu: Menu, file: TAbstractFile): void {
    if (!(file instanceof TFile) || file.extension !== "md") return;
    if (!this.router.isRoutable(file)) return;
    menu.addItem((item) =>
      item
        .setTitle("Open as visual mind map")
        .setIcon("git-fork")
        .onClick(() => {
          const leaf = this.app.workspace.getLeaf();
          if (leaf) this.router.routeToVisual(leaf, file);
        }),
    );
  }
}
