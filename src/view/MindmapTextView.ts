/**
 * MindmapTextView: the plugin's `TextFileView` (design spec §7.4, §9).
 *
 * Milestone 2 scope: file lifecycle (getViewData/setViewData/requestSave),
 * external-change refresh with inline-edit cancellation, save-failure
 * banner, diagnostic shell, empty tagged-file state, and a read-only debug
 * tree that proves lifecycle and external updates. Editing arrives with
 * Milestones 3–4; `applyCommand` already runs every edit through the
 * transaction engine so persistence is exercised end to end.
 */
import { Notice, Scope, TextFileView, setIcon, type ViewStateResult, type WorkspaceLeaf } from "obsidian";
import { NODE_WARNING_THRESHOLD, VIEW_TYPE_NATIVE_MINDMAP } from "@/shared/constants";
import { hasTriggerTag, parseMindmap } from "@/markdown/parse";
import { applyTreeCommand } from "@/markdown/transactions";
import type { MindmapNode, ParseResult, SourceRange } from "@/markdown/types";
import type { TreeCommand } from "@/model/commands";
import { flattenTree } from "@/model/ephemeral-key";
import { HistoryStack } from "@/model/history";
import { OutlineRenderer } from "@/outline/renderer";
import { MapRenderer } from "@/mindmap/renderer";
import { anchoredScroll, wheelZoomFactor } from "@/shared/camera";
import type { MindmapMode } from "@/settings/types";

export interface MindmapViewState {
  [key: string]: unknown;
  file?: string;
  mode?: MindmapMode;
  foldedNodeKeys?: string[];
  transform?: { x: number; y: number; zoom: number } | null;
  outlineZoom?: number;
}

/** Canonical new-file template (design spec §5). */
export const CANONICAL_TEMPLATE = [
  "---",
  "tags:",
  "  - mindmap",
  "---",
  "",
  "# Central topic",
  "",
  "- First branch",
  "  - Child with [[Related note]]",
  "- Second branch",
  "",
].join("\n");

export interface MindmapSettingsSnapshot {
  defaultMode: MindmapMode;
  reducedMotion: boolean;
}

export class MindmapTextView extends TextFileView {
  mode: MindmapMode;
  private history = new HistoryStack();
  private parsed: ParseResult = parseMindmap("");
  /** True while an uncommitted inline edit exists (M3 wires the editor). */
  private editing = false;
  private saveError: string | null = null;
  private openSourceHandler: (() => void) | null = null;
  private readonly settingsSnapshot: () => MindmapSettingsSnapshot;
  private shellBuilt = false;
  private bodyEl!: HTMLElement;
  private modeButtons = new Map<MindmapMode, HTMLButtonElement>();
  private undoButton: HTMLButtonElement | null = null;
  private redoButton: HTMLButtonElement | null = null;
  private handledHistoryEvent: KeyboardEvent | null = null;
  private outlineStageEl: HTMLElement | null = null;

  constructor(leaf: WorkspaceLeaf, settingsSnapshot: () => MindmapSettingsSnapshot) {
    super(leaf);
    this.settingsSnapshot = settingsSnapshot;
    this.mode = settingsSnapshot().defaultMode;
  }

  // -- View identity ---------------------------------------------------------

  getViewType(): string {
    return VIEW_TYPE_NATIVE_MINDMAP;
  }

  getDisplayText(): string {
    return this.file ? `${this.file.basename} (mind map)` : "Mind map";
  }

  getIcon(): string {
    return "git-fork";
  }

  /** Workspace-restorable view state (§6.1). */
  getState(): MindmapViewState {
    return {
      file: this.file?.path,
      mode: this.mode,
      foldedNodeKeys: this.mode === "mindmap"
        ? this.mapRenderer?.getFoldedKeys() ?? []
        : this.outlineRenderer?.getState().folded
          ? Array.from(this.outlineRenderer.getState().folded)
          : [],
      transform: this.mode === "mindmap" ? (this.mapRenderer?.getTransform() ?? null) : null,
      outlineZoom: this.outlineZoom,
    };
  }

  async setState(state: MindmapViewState, result?: ViewStateResult): Promise<void> {
    // TextFileView.setState owns file loading (state.file -> open ->
    // setViewData). Without it the view stays empty in real Obsidian.
    await super.setState(state, result as ViewStateResult);
    if (state.mode === "outline" || state.mode === "mindmap") this.mode = state.mode;
    // Fold keys and camera are view-local (§4.2): reapplied after the next
    // render rather than written into the document.
    this.pendingViewState = {
      foldedNodeKeys: Array.isArray(state.foldedNodeKeys) ? state.foldedNodeKeys : [],
      transform:
        state.transform && typeof state.transform.x === "number"
          ? state.transform
          : null,
    };
    if (typeof state.outlineZoom === "number" && Number.isFinite(state.outlineZoom)) {
      this.outlineZoom = this.clampOutlineZoom(state.outlineZoom);
    }
    // Workspace restore happens before render; a live re-parent may call
    // setState on an already-drawn map, so apply immediately when we can.
    if (this.mode === "mindmap" && this.mapRenderer && this.parsed.ok) {
      this.mapRenderer.restoreState(
        this.pendingViewState.foldedNodeKeys,
        this.pendingViewState.transform,
        this.parsed.document,
      );
      this.pendingViewState = null;
    }
  }

  // -- File lifecycle (§7.4) ---------------------------------------------------

  getViewData(): string {
    return typeof this.data === "string" ? this.data : "";
  }

  setViewData(data: string, clear: boolean): void {
    const isExternal = !clear && this.data !== data && this.file !== null;
    if (isExternal && this.editing) {
      this.cancelActiveEdit();
      new Notice("File changed outside this view; the unfinished node edit was cancelled.");
    } else if (isExternal) {
      new Notice("File changed outside this view; showing the latest content.");
    }
    this.data = data;
    this.parsed = parseMindmap(this.data);
    if (clear) this.history.reset();
    if (this.shellBuilt) this.render();
  }

  onload(): void {
    this.buildShell();
    this.bindHistoryHotkeys();
    // Obsidian 1.13 sets TextFileView.data to null until setState loads the
    // file, even though the public type is string. Keep the view loadable;
    // setViewData will replace this sentinel with the exact source bytes.
    if (typeof this.data !== "string") this.data = "";
    this.parsed = parseMindmap(this.data);
    this.history.reset();
    this.render();
  }

  onunload(): void {
    this.cancelActiveEdit();
    this.cancelOutlineZoomGesture();
    this.containerEl.removeClass("native-mindmap-leaf");
  }

  /**
   * Obsidian calls this when the view is reused for a completely different
   * file (setViewData with clear): drop editor state and history.
   */
  clear(): void {
    this.cancelActiveEdit();
    this.history.reset();
    this.parsed = parseMindmap("");
    if (this.shellBuilt) this.bodyEl.empty();
  }

  // -- Editing bridge --------------------------------------------------------

  /** Runs one structural command through the transaction engine. */
  applyCommand(command: TreeCommand): boolean {
    if (!this.parsed.ok) return false;
    const result = applyTreeCommand(this.data, this.parsed.document, command);
    if (!result.ok) {
      new Notice(result.diagnostic.message);
      return false;
    }
    const previous = this.data;
    this.data = result.transaction.source;
    this.parsed = { ok: true, document: result.transaction.document };
    this.history.push(command, result.transaction, previous);
    this.requestSave();
    this.render(result.transaction.selectionKey ?? command.nodeKey);
    return true;
  }

  undo(): boolean {
    const snapshot = this.history.undo(this.data);
    if (!snapshot) return false;
    this.data = snapshot.source;
    this.parsed = parseMindmap(this.data);
    this.requestSave();
    this.render();
    return true;
  }

  redo(): boolean {
    const snapshot = this.history.redo(this.data);
    if (!snapshot) return false;
    this.data = snapshot.source;
    this.parsed = parseMindmap(this.data);
    this.requestSave();
    this.render();
    return true;
  }

  get canUndo(): boolean {
    return this.history.canUndo;
  }

  get canRedo(): boolean {
    return this.history.canRedo;
  }

  /** Mod+Z / Mod+Shift+Z while this view is focused (design spec §8.2). */
  private bindHistoryHotkeys(): void {
    this.scope = new Scope(this.app.scope);
    this.scope.register(["Mod"], "z", (event) => {
      if (event.shiftKey) return true;
      return this.applyHistoryHotkey(event, false) ? false : true;
    });
    this.scope.register(["Mod", "Shift"], "z", (event) => {
      return this.applyHistoryHotkey(event, true) ? false : true;
    });
    this.contentEl.addEventListener(
      "keydown",
      (event) => {
        if (!(event.metaKey || event.ctrlKey)) return;
        if (event.key !== "z" && event.key !== "Z") return;
        if (!this.applyHistoryHotkey(event, event.shiftKey)) return;
        event.preventDefault();
        event.stopPropagation();
      },
      true,
    );
  }

  private applyHistoryHotkey(event: KeyboardEvent, redo: boolean): boolean {
    const target = event.target;
    if (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement) return false;
    if (target instanceof HTMLElement && target.isContentEditable) return false;
    if (this.handledHistoryEvent === event) return true;
    this.handledHistoryEvent = event;
    if (redo) this.redo();
    else this.undo();
    return true;
  }

  setMode(mode: MindmapMode): void {
    this.mode = mode;
    this.render();
  }

  /** Replaces empty invalid content with the canonical template (§9). */
  async initializeEmptyFile(): Promise<void> {
    this.data = CANONICAL_TEMPLATE;
    this.parsed = parseMindmap(this.data);
    this.history.reset();
    this.requestSave();
    await this.save();
    this.render();
  }

  /** Flush before converting the leaf to native Markdown (§7.4). */
  async flushBeforeSourceSwitch(): Promise<void> {
    await this.save();
  }

  setOpenSourceHandler(handler: () => void): void {
    this.openSourceHandler = handler;
  }

  requestOpenSource(): void {
    this.openSourceHandler?.();
  }

  cancelActiveEdit(): void {
    this.editing = false;
  }

  /** Marks an uncommitted inline edit as active (editor hook, M3). */
  beginActiveEdit(): void {
    this.editing = true;
  }

  isEditingActive(): boolean {
    return this.editing;
  }

  save(): Promise<void> {
    return super.save().then(
      () => {
        if (this.saveError !== null) {
          this.saveError = null;
          this.render();
        }
      },
      (error: unknown) => {
        this.saveError =
          error instanceof Error ? error.message : "Saving the mind map file failed.";
        this.render();
        throw error;
      },
    );
  }

  hasSaveError(): boolean {
    return this.saveError !== null;
  }

  getParseResult(): ParseResult {
    return this.parsed;
  }

  get nodeCount(): number {
    return this.parsed.ok ? flattenTree(this.parsed.document.root).length : 0;
  }

  /** Changed source ranges of the last applied transaction (test surface). */
  getLastChangedRanges(): SourceRange[] {
    return [];
  }

  // -- Rendering -----------------------------------------------------------------

  private buildShell(): void {
    this.contentEl.empty();
    this.contentEl.addClass("native-mindmap");
    this.containerEl.addClass("native-mindmap-leaf");
    this.contentEl.setAttribute("data-view-type", VIEW_TYPE_NATIVE_MINDMAP);
    this.contentEl.toggleClass("is-reduced-motion", this.settingsSnapshot().reducedMotion);

    this.bodyEl = this.contentEl.createDiv({ cls: "native-mindmap-body" });
    this.buildFloatingChrome();
    this.shellBuilt = true;
  }

  /**
   * Outline / Mind map / Open source sit in one floating pill on the canvas,
   * top-aligned with the left map rail. The Obsidian view header stays native
   * (breadcrumbs only) so its height matches other notes.
   */
  private buildFloatingChrome(): void {
    const chrome = this.contentEl.createDiv({
      cls: "nmm-float-mode",
      attr: { role: "toolbar", "aria-label": "View mode" },
    });
    const switcher = chrome.createDiv({ cls: "native-mindmap-mode-switch" });
    for (const mode of ["outline", "mindmap"] as const) {
      const label = mode === "outline" ? "Outline" : "Mind map";
      const button = switcher.createEl("button", {
        cls: "native-mindmap-mode-button",
        text: label,
        attr: { "data-mode": mode, "aria-label": label, title: label },
      });
      button.setAttribute("aria-pressed", String(this.mode === mode));
      button.addEventListener("click", () => this.setMode(mode));
      this.modeButtons.set(mode, button);
    }
    const source = switcher.createEl("button", {
      cls: "native-mindmap-mode-button nmm-float-source",
      attr: { "aria-label": "Open Markdown source", title: "Open Markdown source" },
    });
    setIcon(source, "file-text");
    source.addEventListener("click", () => this.requestOpenSource());
  }

  private render(restoredSelection?: string): void {
    this.bodyEl.empty();

    if (this.saveError !== null) this.renderSaveError();
    if (!this.parsed.ok) {
      const emptyEligible =
        hasTriggerTag(this.data) &&
        this.parsed.diagnostics.every(
          (d) => d.code === "MISSING_ROOT" || d.code === "MISSING_TREE",
        );
      if (emptyEligible) this.renderEmptyState();
      else this.renderDiagnostics();
      this.updateToolbar();
      return;
    }
    if (this.nodeCount > NODE_WARNING_THRESHOLD) this.renderLargeFileWarning();
    if (this.mode === "outline") {
      this.renderOutline(restoredSelection);
    } else {
      this.renderMap(restoredSelection);
    }
    this.updateToolbar();
  }

  private mapRenderer: MapRenderer | null = null;
  private pendingViewState: {
    foldedNodeKeys: string[];
    transform: { x: number; y: number; zoom: number } | null;
  } | null = null;

  private renderMap(restoredSelection?: string): void {
    if (!this.parsed.ok) return;
    const host = {
      applyCommand: (command: TreeCommand) => this.applyCommand(command),
      getDocument: () => (this.parsed.ok ? this.parsed.document : null),
      getSelectionKey: () => this.mapRenderer?.getSelectionKey() ?? undefined,
      openLink: (target: string) => this.openLinkText(target),
      resolveEmbed: (target: string) => this.resolveEmbed(target),
      reducedMotion: this.settingsSnapshot().reducedMotion,
      onTransformChange: (zoom: number) => this.syncZoomReadout(zoom),
    };
    const stage = this.bodyEl.createDiv({ cls: "native-mindmap-map-stage" });
    const renderer = new MapRenderer(stage, host);
    this.mapRenderer = renderer;
    renderer.render(this.parsed.document, restoredSelection);
    if (this.pendingViewState) {
      renderer.restoreState(
        this.pendingViewState.foldedNodeKeys,
        this.pendingViewState.transform,
        this.parsed.document,
      );
      this.pendingViewState = null;
    } else {
      renderer.fitToView();
    }
    this.buildMapTools(renderer);
  }

  private zoomReadout: HTMLButtonElement | null = null;

  private syncZoomReadout(zoom: number): void {
    if (this.zoomReadout) this.zoomReadout.textContent = `${Math.round(zoom * 100)}%`;
  }

  /** Floating tool rail and zoom cluster (UI spec §6.2–6.3): icon-only
   * controls with tooltips, mirroring the Whimsical canvas chrome. */
  private buildMapTools(renderer: MapRenderer): void {
    const rail = this.bodyEl.createDiv({ cls: "nmm-map-rail", attr: { role: "toolbar", "aria-label": "Mind map tools" } });

    const doc = () => (this.parsed.ok ? this.parsed.document : null);

    const iconTool = (
      parent: HTMLElement,
      icon: string,
      label: string,
      extraCls = "",
    ): HTMLButtonElement => {
      const button = parent.createEl("button", {
        cls: "nmm-map-tool" + (extraCls ? " " + extraCls : ""),
        attr: { "aria-label": label, title: label },
      });
      setIcon(button, icon);
      return button;
    };

    const select = iconTool(rail, "mouse-pointer-2", "Select tool", "nmm-is-active");
    select.setAttribute("aria-pressed", "true");
    const pan = iconTool(rail, "hand", "Pan tool");
    pan.setAttribute("aria-pressed", "false");
    const syncMode = () => {
      const isPan = renderer.getPointerMode() === "pan";
      pan.toggleClass("nmm-is-active", isPan);
      pan.setAttribute("aria-pressed", String(isPan));
      select.toggleClass("nmm-is-active", !isPan);
      select.setAttribute("aria-pressed", String(!isPan));
    };
    select.addEventListener("click", () => {
      renderer.setPointerMode("select");
      syncMode();
    });
    pan.addEventListener("click", () => {
      renderer.setPointerMode("pan");
      syncMode();
    });

    iconTool(rail, "corner-down-right", "Add child to selected node").addEventListener("click", () => {
      const d = doc();
      if (d) renderer.toolInsertChild(d);
    });
    iconTool(rail, "plus", "Add sibling after selected node").addEventListener("click", () => {
      const d = doc();
      if (d) renderer.toolInsertSibling(d);
    });
    iconTool(rail, "chevrons-down-up", "Fold all branches").addEventListener("click", () => {
      const d = doc();
      if (!d) return;
      if (renderer.allFolded()) renderer.unfoldAll();
      else renderer.foldAll(d);
    });

    const zoom = this.bodyEl.createDiv({ cls: "nmm-map-zoom", attr: { role: "toolbar", "aria-label": "Zoom controls" } });
    const historyGroup = zoom.createDiv({ cls: "nmm-map-zoom-group" });
    iconTool(historyGroup, "undo-2", "Undo").addEventListener("click", () => this.undo());
    iconTool(historyGroup, "redo-2", "Redo").addEventListener("click", () => this.redo());

    const zoomGroup = zoom.createDiv({ cls: "nmm-map-zoom-group" });
    iconTool(zoomGroup, "maximize", "Fit to view")
      .addEventListener("click", () => renderer.fitToView());
    iconTool(zoomGroup, "minus", "Zoom out")
      .addEventListener("click", () => renderer.zoomBy(1 / 1.2));
    const pct = zoomGroup.createEl("button", { cls: "nmm-map-tool nmm-map-zoom-pct", text: "100%", attr: { "aria-label": "Reset zoom to 100%" } });
    this.zoomReadout = pct;
    // The camera may already be restored from view state (§6.1).
    pct.textContent = `${Math.round(renderer.getTransform().zoom * 100)}%`;
    pct.addEventListener("click", () => renderer.zoomTo(1));
    iconTool(zoomGroup, "plus", "Zoom in")
      .addEventListener("click", () => renderer.zoomBy(1.2));
  }

  private outlineRenderer: OutlineRenderer | null = null;
  private outlineZoom = 1;
  private static readonly OUTLINE_ZOOM_MIN = 0.5;
  private static readonly OUTLINE_ZOOM_MAX = 2;

  private renderOutline(restoredSelection?: string): void {
    if (!this.parsed.ok) return;
    this.cancelOutlineZoomGesture();
    const host = {
      app: this.app,
      applyCommand: (command: TreeCommand) => this.applyCommand(command),
      getDocument: () => (this.parsed.ok ? this.parsed.document : null),
      getSelectionKey: () => this.outlineRenderer?.getState().selectedKey ?? undefined,
      openLink: (target: string) => this.openLinkText(target),
    };
    const stage = this.bodyEl.createDiv({ cls: "native-mindmap-outline-stage" });
    this.outlineStageEl = stage;
    const renderer = new OutlineRenderer(stage, host);
    renderer.embedResolver = (target) => this.resolveEmbed(target);
    this.outlineRenderer = renderer;
    if (restoredSelection) {
      renderer.selectFirst(this.parsed.document);
      void restoredSelection;
    }
    renderer.render(this.parsed.document, restoredSelection);
    this.applyOutlineZoom(stage);
    this.buildOutlineZoom(stage);
    // Enter edit mode immediately for newly created empty nodes (§8.2).
    if (restoredSelection) {
      const node = flattenTree(this.parsed.document.root).find(
        (n) => n.ephemeralKey === restoredSelection,
      );
      if (node?.labelRaw === "") renderer.beginEdit(restoredSelection, this.parsed.document);
    }
  }

  private clampOutlineZoom(zoom: number): number {
    return Math.min(
      MindmapTextView.OUTLINE_ZOOM_MAX,
      Math.max(MindmapTextView.OUTLINE_ZOOM_MIN, zoom),
    );
  }

  private applyOutlineZoom(
    stage: HTMLElement,
    around?: { scrollX: number; scrollY: number; pointerX: number; pointerY: number; zoom: number },
  ): void {
    this.outlineRenderer?.applyZoom(this.outlineZoom);
    if (around && around.zoom > 0) {
      const ratio = this.outlineZoom / around.zoom;
      stage.scrollLeft = anchoredScroll(around.scrollX, around.pointerX, ratio);
      stage.scrollTop = anchoredScroll(around.scrollY, around.pointerY, ratio);
    } else {
      stage.scrollLeft = Math.max(0, (stage.scrollWidth - stage.clientWidth) / 2);
    }
    this.syncZoomReadout(this.outlineZoom);
  }

  private zoomOutlineBy(
    factor: number,
    origin?: { clientX: number; clientY: number },
  ): void {
    const stage = this.outlineStageEl ?? this.bodyEl.querySelector(".native-mindmap-outline-stage");
    if (!(stage instanceof HTMLElement)) return;
    const rect = stage.getBoundingClientRect();
    const pointerX = origin ? origin.clientX - rect.left : stage.clientWidth / 2;
    const pointerY = origin ? origin.clientY - rect.top : stage.clientHeight / 2;
    const around = {
      scrollX: stage.scrollLeft,
      scrollY: stage.scrollTop,
      pointerX,
      pointerY,
      zoom: this.outlineZoom,
    };
    this.outlineZoom = this.clampOutlineZoom(this.outlineZoom * factor);
    this.applyOutlineZoom(stage, around);
  }

  private cancelOutlineZoomGesture(): void {
    this.outlineStageEl = null;
  }

  private buildOutlineZoom(stage: HTMLElement): void {
    const zoom = this.bodyEl.createDiv({
      cls: "nmm-map-zoom",
      attr: { role: "toolbar", "aria-label": "Outline zoom controls" },
    });
    const iconTool = (
      parent: HTMLElement,
      icon: string,
      label: string,
    ): HTMLButtonElement => {
      const button = parent.createEl("button", {
        cls: "nmm-map-tool",
        attr: { "aria-label": label, title: label },
      });
      setIcon(button, icon);
      return button;
    };
    const historyGroup = zoom.createDiv({ cls: "nmm-map-zoom-group" });
    iconTool(historyGroup, "undo-2", "Undo").addEventListener("click", () => this.undo());
    iconTool(historyGroup, "redo-2", "Redo").addEventListener("click", () => this.redo());
    const group = zoom.createDiv({ cls: "nmm-map-zoom-group" });
    iconTool(group, "minus", "Zoom out").addEventListener("click", () => this.zoomOutlineBy(1 / 1.2));
    const pct = group.createEl("button", {
      cls: "nmm-map-tool nmm-map-zoom-pct",
      text: `${Math.round(this.outlineZoom * 100)}%`,
      attr: { "aria-label": "Reset zoom to 100%" },
    });
    this.zoomReadout = pct;
    pct.addEventListener("click", () => {
      this.outlineZoom = 1;
      this.applyOutlineZoom(stage);
    });
    iconTool(group, "plus", "Zoom in").addEventListener("click", () => this.zoomOutlineBy(1.2));
    stage.addEventListener(
      "wheel",
      (event) => {
        if (!(event.metaKey || event.ctrlKey)) return;
        event.preventDefault();
        this.zoomOutlineBy(wheelZoomFactor(event.deltaY), {
          clientX: event.clientX,
          clientY: event.clientY,
        });
      },
      { passive: false },
    );
  }

  /** Internal links open through the workspace (§8.4). */
  private openLinkText(target: string): void {
    const sourcePath = this.file?.path ?? "";
    void this.app.workspace.openLinkText(target, sourcePath, false);
  }

  /** Direct image embeds resolve via getFirstLinkpathDest (§8.4). */
  private resolveEmbed(target: string): { kind: "image" | "file"; url: string } | null {
    const sourcePath = this.file?.path ?? "";
    const dest = this.app.metadataCache.getFirstLinkpathDest(target, sourcePath);
    if (!dest) return null;
    const isImage = /\.(png|jpe?g|gif|webp|svg|bmp|avif)$/i.test(dest.path);
    return { kind: isImage ? "image" : "file", url: this.app.vault.getResourcePath(dest) };
  }

  private updateToolbar(): void {
    for (const [mode, button] of this.modeButtons) {
      button.setAttribute("aria-pressed", String(this.mode === mode));
    }
    this.undoButton = this.contentEl.querySelector<HTMLButtonElement>(
      '.nmm-map-zoom .nmm-map-tool[aria-label="Undo"]',
    );
    this.redoButton = this.contentEl.querySelector<HTMLButtonElement>(
      '.nmm-map-zoom .nmm-map-tool[aria-label="Redo"]',
    );
    this.undoButton?.toggleAttribute("disabled", !this.canUndo);
    this.redoButton?.toggleAttribute("disabled", !this.canRedo);
  }

  private renderSaveError(): void {
    const banner = this.bodyEl.createDiv({
      cls: "native-mindmap-error-banner",
      attr: { role: "alert" },
    });
    banner.createSpan({ text: `Saving failed: ${this.saveError ?? "unknown error"}` });
    const retry = banner.createEl("button", { text: "Retry" });
    retry.addEventListener("click", () => {
      void this.save().catch(() => undefined);
    });
    const openSource = banner.createEl("button", { text: "Open source" });
    openSource.addEventListener("click", () => this.requestOpenSource());
  }

  private renderEmptyState(): void {
    const empty = this.bodyEl.createDiv({ cls: "native-mindmap-empty" });
    empty.createEl("p", {
      text: "This mind map file is empty. Initialize it with the canonical template?",
    });
    const preview = empty.createEl("pre", { cls: "native-mindmap-template-preview" });
    preview.textContent = CANONICAL_TEMPLATE;
    const init = empty.createEl("button", {
      text: "Initialize",
      cls: "native-mindmap-action-button mod-cta",
    });
    init.addEventListener("click", () => void this.initializeEmptyFile());
    const source = empty.createEl("button", { text: "Open source" });
    source.addEventListener("click", () => this.requestOpenSource());
  }

  private renderDiagnostics(): void {
    if (this.parsed.ok) return;
    const shell = this.bodyEl.createDiv({
      cls: "native-mindmap-diagnostics",
      attr: { role: "region", "aria-label": "Document diagnostics" },
    });
    shell.createEl("p", {
      text: "This document cannot be shown as a mind map yet. Fix the source to continue.",
    });
    const list = shell.createEl("ul");
    for (const diagnostic of this.parsed.diagnostics) {
      const item = list.createEl("li", { cls: "native-mindmap-diagnostic" });
      item.createSpan({
        cls: "native-mindmap-diagnostic-code",
        text: diagnostic.code,
      });
      item.createSpan({ text: `Line ${diagnostic.line}: ${diagnostic.message}` });
    }
    const source = shell.createEl("button", { text: "Open source" });
    source.addEventListener("click", () => this.requestOpenSource());
    const copy = shell.createEl("button", { text: "Copy diagnostic" });
    copy.addEventListener("click", () => {
      const text = this.parsed.ok
        ? ""
        : this.parsed.diagnostics
            .map((d) => `${d.code} (line ${d.line}): ${d.message}`)
            .join("\n");
      void this.contentEl.ownerDocument.defaultView?.navigator.clipboard?.writeText(text);
      new Notice("Diagnostic copied.");
    });
  }

  private renderLargeFileWarning(): void {
    const warning = this.bodyEl.createDiv({
      cls: "native-mindmap-warning-banner",
      attr: { role: "status" },
    });
    warning.createSpan({
      text: `Large document: ${this.nodeCount} nodes (budget is ${NODE_WARNING_THRESHOLD}). Interaction may be slower.`,
    });
    const source = warning.createEl("button", { text: "Open source" });
    source.addEventListener("click", () => this.requestOpenSource());
  }

  /** Read-only proof-of-lifecycle tree (M2 deliverable). */
  private renderDebugTree(): void {
    if (!this.parsed.ok) return;
    const treeEl = this.bodyEl.createDiv({
      cls: "native-mindmap-debug-tree",
      attr: { "aria-label": "Mind map debug tree", role: "tree" },
    });
    const build = (node: MindmapNode, parent: HTMLElement): void => {
      const row = parent.createDiv({
        cls: "native-mindmap-debug-node",
        attr: {
          "data-depth": String(node.depth),
          "data-key": node.ephemeralKey,
          role: "treeitem",
        },
      });
      row.createSpan({ cls: "native-mindmap-debug-label", text: node.labelRaw });
      for (const child of node.children) build(child, row);
    };
    build(this.parsed.document.root, treeEl);
  }
}
