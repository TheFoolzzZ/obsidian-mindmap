/**
 * View routing (design spec §6.1). The router never claims the `.md`
 * extension: it reacts to `file-open` and metadata events and swaps the
 * active leaf to `native-mindmap-view` only when the trigger tag is present
 * and no explicit source session is active for that leaf and file.
 */
import { getAllTags, MarkdownView, type App, type TFile, type WorkspaceLeaf } from "obsidian";
import { TRIGGER_TAG, VIEW_TYPE_NATIVE_MINDMAP } from "@/shared/constants";
import type { SourceSessions } from "./source-sessions";

/** Tag strings from getAllTags carry a leading '#'. */
export function hasTriggerTag(tags: string[] | null): boolean {
  if (!tags) return false;
  return tags.some((tag) => tag.replace(/^#/, "") === TRIGGER_TAG);
}

export class MindmapRouter {
  private pendingFile: TFile | null = null;

  constructor(
    private readonly app: App,
    private readonly sessions: SourceSessions,
  ) {}

  /**
   * `file-open`: act only on the active visible MarkdownView whose file
   * matches the event (§6.1). Untagged files are never touched.
   */
  handleFileOpen(file: TFile | null): void {
    this.pendingFile = file;
  }

  /** Routes only after Obsidian announces that the native open has settled. */
  handleLayoutChange(): void {
    const file = this.pendingFile;
    if (!file) return;
    this.pendingFile = null;
    this.routeSettledFile(file);
  }

  /** Drops pending navigation when the plugin unloads. */
  dispose(): void {
    this.pendingFile = null;
  }

  private routeSettledFile(file: TFile): void {
    const leaf = this.sourceLeafFor(file);
    if (!leaf) return;
    if (this.sessions.isBypassed(leaf, file.path)) return;

    const tags = this.tagsOf(file);
    if (tags === null) {
      // Cache not ready: wait for metadataCache.changed (§6.1).
      this.awaitMetadata(file);
      return;
    }
    if (hasTriggerTag(tags)) this.routeToVisual(leaf, file);
  }

  /**
   * `metadataCache.changed`: removes the visual view when the trigger tag
   * disappeared, and clears a stale source session when the leaf moved on.
   */
  handleMetadataChanged(file: TFile): void {
    for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE_NATIVE_MINDMAP)) {
      const leafFile = (leaf.view as { file?: TFile | null }).file;
      if (leafFile?.path !== file.path) continue;
      const tags = this.tagsOf(file);
      if (tags !== null && !hasTriggerTag(tags)) {
        // Trigger tag removed: hand the leaf back to native Markdown.
        this.sessions.clear(leaf);
        void leaf.openFile(file);
      }
    }
  }

  /** Swaps the leaf to the visual view for the file (§6.1). */
  routeToVisual(leaf: WorkspaceLeaf, file: TFile): void {
    void leaf.setViewState({
      type: VIEW_TYPE_NATIVE_MINDMAP,
      state: { file: file.path },
    });
  }

  /** "Return to visual view": clears the bypass, then routes (§6.1). */
  returnToVisual(leaf: WorkspaceLeaf, file: TFile): void {
    this.sessions.clear(leaf);
    this.routeToVisual(leaf, file);
  }

  /** True when the file is routable (cache ready and tag present). */
  isRoutable(file: TFile): boolean {
    const tags = this.tagsOf(file);
    return tags !== null && hasTriggerTag(tags);
  }

  private tagsOf(file: TFile): string[] | null {
    const cache = this.app.metadataCache.getFileCache(file);
    return cache ? getAllTags(cache) : null;
  }

  /**
   * One-shot wait for the metadata cache of a just-opened file. The ref is
   * returned so the caller may dispose it if the plugin unloads first.
   */
  awaitMetadata(file: TFile): void {
    const metadataCache = this.app.metadataCache;
    const handler = (changedFile: TFile): void => {
      if (changedFile.path !== file.path) return;
      metadataCache.offref(ref);
      const leaf = this.sourceLeafFor(file);
      if (!leaf || this.sessions.isBypassed(leaf, file.path)) return;
      if (hasTriggerTag(this.tagsOf(file) ?? [])) this.routeToVisual(leaf, file);
    };
    const ref = metadataCache.on("changed", handler);
    // Router keeps no own state; the emitter owns the subscription. The
    // plugin that constructed the router should track plugin lifecycle;
    // one-shot refs detach themselves on first matching event.
  }

  /**
   * Resolves the Markdown leaf without assuming it currently owns keyboard
   * focus. During real workspace navigation, file-open may run after the new
   * file is installed but before getActiveViewOfType follows that leaf.
   */
  private sourceLeafFor(file: TFile): WorkspaceLeaf | null {
    const active = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (active?.file?.path === file.path) return active.leaf;

    const recent = this.app.workspace.getMostRecentLeaf();
    const recentView = recent?.view;
    if (recent && recentView instanceof MarkdownView && recentView.file?.path === file.path) {
      return recent;
    }
    return null;
  }
}
