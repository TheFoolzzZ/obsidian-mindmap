/**
 * Outline renderer (design spec §8.2, UI spec §5).
 *
 * Owns the semantic DOM: rows with role=treeitem, fold chevrons/dots,
 * inline label editor, drag handles, link/embed display, and the keyboard
 * model. Structural edits always go through `view.applyCommand` (the
 * transaction engine); this module never touches `data` directly.
 */
import { setIcon } from "obsidian";
import type { MindmapDocument, MindmapNode } from "@/markdown/types";
import { parseLabel, type LabelSegment } from "@/markdown/inline";
import { flattenTree } from "@/model/ephemeral-key";
import { findParent } from "@/markdown/tree-ops";
import { LinkSuggest } from "@/obsidian/link-suggest";
import type { TreeCommand } from "@/model/commands";
import { editorToLabel, insertEditorNewline, labelToEditor } from "@/markdown/label-breaks";
import { measureOutlineEditingBox } from "@/mindmap/layout";
import {
  findNodeByKey,
  navigation,
  type OutlineState,
} from "./state";

export interface OutlineHost {
  /** Applies a structural command; returns success. */
  applyCommand(command: TreeCommand): boolean;
  /** Raw source for range slicing (label/body text extraction). */
  getDocument(): MindmapDocument | null;
  /** Current selection key after edits (best-effort restore). */
  getSelectionKey(): string | undefined;
  openLink(target: string, alias?: string): void;
  /** App handle for link suggestions and embed resolution. */
  readonly app: import("obsidian").App;
}

export class OutlineRenderer {
  private state: OutlineState = { selectedKey: null, folded: new Set() };
  private containerEl: HTMLElement;
  private host: OutlineHost;
  private editingKey: string | null = null;
  private draggingKey: string | null = null;
  private dropIndicator: { key: string; zone: "before" | "after" | "child" } | null = null;
  private sizerEl: HTMLElement | null = null;
  private treeEl: HTMLElement | null = null;
  private naturalWidth = 0;
  private naturalHeight = 0;
  private zoom = 1;

  constructor(containerEl: HTMLElement, host: OutlineHost) {
    this.containerEl = containerEl;
    this.host = host;
  }

  render(document: MindmapDocument, restoredSelection?: string): void {
    if (restoredSelection) this.state.selectedKey = restoredSelection;
    this.containerEl.empty();
    const world = this.containerEl.createDiv({ cls: "nmm-outline-world" });
    const sizer = world.createDiv({ cls: "nmm-outline-sizer" });
    const treeEl = sizer.createDiv({
      cls: "nmm-outline",
      attr: { role: "tree", "aria-label": "Mind map outline", tabindex: "0" },
    });
    treeEl.createDiv({ cls: "nmm-outline-drop-line", attr: { "aria-hidden": "true" } });
    treeEl.addEventListener("keydown", (event) => this.onKeyDown(event, document));
    this.sizerEl = sizer;
    this.treeEl = treeEl;
    this.naturalWidth = 0;
    this.naturalHeight = 0;
    this.buildRows(treeEl, document);
    this.scheduleMeasure();
  }

  getState(): OutlineState {
    return this.state;
  }

  /**
   * Measure unscaled size only after real layout. Never lock the tree to a
   * 1px fallback — that clips every label behind the fold chevron.
   */
  measureNatural(): boolean {
    const tree = this.treeEl;
    const sizer = this.sizerEl;
    if (!tree || !sizer) return false;
    sizer.style.removeProperty("width");
    sizer.style.removeProperty("height");
    tree.style.removeProperty("width");
    const width = tree.offsetWidth;
    const height = tree.offsetHeight;
    if (width < 32 || height < 8) return false;
    this.naturalWidth = width;
    this.naturalHeight = height;
    return true;
  }

  /**
   * Scale the outline. Mutates the transform layer; sizes the sizer only
   * when the tree has a real layout box so zoom never collapses the text.
   */
  applyZoom(zoom: number): void {
    const sizer = this.sizerEl;
    const tree = this.treeEl;
    if (!sizer || !tree) return;
    this.zoom = zoom;
    tree.style.transform = `scale(${zoom})`;
    if (this.naturalWidth < 32 || this.naturalHeight < 8) this.measureNatural();
    if (this.naturalWidth < 32 || this.naturalHeight < 8) return;
    sizer.style.width = `${this.naturalWidth * zoom}px`;
    sizer.style.height = `${this.naturalHeight * zoom}px`;
  }

  private scheduleMeasure(): void {
    const win = this.containerEl.ownerDocument.defaultView;
    const apply = (): void => {
      this.measureNatural();
      this.applyZoom(this.zoom);
    };
    if (!win) {
      apply();
      return;
    }
    win.requestAnimationFrame(apply);
  }

  /** Keyboard model (§8.2). */
  private onKeyDown(event: KeyboardEvent, document: MindmapDocument): void {
    const key = this.state.selectedKey;
    if (this.editingKey !== null) return; // editor owns its keys
    const node = findNodeByKey(document.root, key);
    const root = document.root;
    const foldedBefore = this.state.folded.size;

    switch (event.key) {
      case "ArrowDown":
        this.state = navigation.moveVertical(this.state, root, 1);
        break;
      case "ArrowUp":
        this.state = navigation.moveVertical(this.state, root, -1);
        break;
      case "ArrowLeft":
        this.state = navigation.moveLeft(this.state, root);
        break;
      case "ArrowRight":
        this.state = navigation.moveRight(this.state, root);
        break;
      case " ":
        if (node) this.state = navigation.toggleFold(this.state, node.ephemeralKey);
        event.preventDefault();
        return;
      case "Tab": {
        event.preventDefault();
        // Shift+Tab is a no-op: hierarchy changes via drag, not indent/outdent.
        if (!node || event.shiftKey) return;
        this.host.applyCommand({ type: "insertChild", nodeKey: node.ephemeralKey, labelRaw: "" });
        return;
      }
      case "F2":
        event.preventDefault();
        if (node) this.beginEdit(node.ephemeralKey, document);
        return;
      case "Enter": {
        event.preventDefault();
        if (!node) return;
        if (node.depth === 0) {
          this.host.applyCommand({ type: "insertChild", nodeKey: node.ephemeralKey, labelRaw: "" });
          return;
        }
        this.host.applyCommand({
          type: "insertSibling",
          nodeKey: node.ephemeralKey,
          position: "after",
          labelRaw: "",
        });
        return;
      }
      case "Backspace":
      case "Delete": {
        event.preventDefault();
        if (!node || node.depth === 0) return;
        if (node.labelRaw === "") {
          this.host.applyCommand({ type: "delete", nodeKey: node.ephemeralKey });
        } else if (node.children.length === 0) {
          this.host.applyCommand({ type: "delete", nodeKey: node.ephemeralKey });
        } else {
          // Subtree delete requires confirmation (§8.2).
          const label = node.labelRaw || "(empty)";
          const confirmed = this.containerEl.ownerDocument.defaultView?.confirm(
            `Delete "${label}" and its ${countDescendants(node)} descendant(s)?`,
          );
          if (confirmed) this.host.applyCommand({ type: "delete", nodeKey: node.ephemeralKey });
        }
        return;
      }
      default:
        return;
    }
    if (this.state.folded.size !== foldedBefore) {
      // Folding changed the visible set: rebuild, then restore focus.
      const selected = this.state.selectedKey;
      this.render(document);
      if (selected) this.focusRow(selected);
      event.preventDefault();
      return;
    }
    if (key !== this.state.selectedKey) this.focusRow(this.state.selectedKey);
    event.preventDefault();
  }

  private focusRow(key: string | null): void {
    const row = key ? this.rowByKey(key) : null;
    const tree = this.containerEl.querySelector(".nmm-outline");
    if (row) {
      row.focus();
    } else {
      (tree as HTMLElement | null)?.focus();
    }
  }

  private rowByKey(key: string): HTMLElement | null {
    return this.containerEl.querySelector(`[data-key="${cssEscape(key)}"]`);
  }

  // -- Row construction --------------------------------------------------------

  private buildRows(treeEl: HTMLElement, document: MindmapDocument): void {
    const source = document.source;
    // Root body blocks render above the tree (source-edited only, §2).
    for (const range of document.rootBodyRanges ?? []) {
      const block = treeEl.createDiv({
        cls: "nmm-outline-rootbody",
        attr: { "data-kind": "root-body" },
      });
      block.textContent = source.slice(range.from, range.to);
    }

    const buildNode = (node: MindmapNode, parent: HTMLElement, branchIndex: number): void => {
      const row = parent.createDiv({
        cls: node.depth > 0
          ? `nmm-outline-row nmm-branch-${branchIndex % 10}`
          : "nmm-outline-row",
        attr: {
          "data-key": node.ephemeralKey,
          "data-depth": String(node.depth),
          role: "treeitem",
          "aria-level": String(node.depth + 1),
          "aria-expanded": node.children.length
            ? String(!this.state.folded.has(node.ephemeralKey))
            : "false",
          tabindex: this.state.selectedKey === node.ephemeralKey ? "0" : "-1",
        },
      });
      if (this.state.selectedKey === node.ephemeralKey) {
        row.addClass("is-selected");
      }
      row.style.setProperty("--nmm-row-depth", String(node.depth));
      // Child rows nest inside their parent row element; only the
      // innermost row may respond to pointer events (no bubble takeover).
      const owns = (event: Event): boolean =>
        event.target instanceof Element && event.target.closest(".nmm-outline-row") === row;
      row.addEventListener("click", (event) => {
        if (!owns(event)) return;
        this.state = navigation.select(this.state, node.ephemeralKey);
        this.syncSelection();
      });
      row.addEventListener("dblclick", (event) => {
        if (!owns(event)) return;
        this.beginEdit(node.ephemeralKey, document);
      });
      this.buildRowContent(row, node);
      if (node.depth > 0) this.attachDrag(row, node, document);

      if (node.children.length > 0) {
        const group = row.createDiv({
          cls: "nmm-outline-group",
          attr: { role: "group" },
        });
        const expanded = !this.state.folded.has(node.ephemeralKey);
        if (expanded) {
          node.children.forEach((child, i) =>
            buildNode(child, group, node.depth === 0 ? i : branchIndex),
          );
        }
      }
    };
    buildNode(document.root, treeEl, 0);

    // Appendix blocks render below the tree (source-edited only).
    for (const range of document.appendixRanges ?? []) {
      const block = treeEl.createDiv({
        cls: "nmm-outline-appendix",
        attr: { "data-kind": "appendix" },
      });
      block.textContent = source.slice(range.from, range.to);
    }
  }

  private buildRowContent(row: HTMLElement, node: MindmapNode): void {
    const main = row.createDiv({ cls: "nmm-outline-row-main" });

    if (node.depth > 0) {
      const handle = main.createDiv({
        cls: "nmm-outline-drag",
        attr: { "aria-hidden": "true" },
      });
      setIcon(handle, "grip-vertical");
    }

    const fold = main.createDiv({ cls: "nmm-outline-fold" });
    if (node.children.length > 0) {
      const chevron = fold.createEl("button", {
        cls: "nmm-outline-chevron",
        attr: {
          type: "button",
          "aria-label": this.state.folded.has(node.ephemeralKey) ? "Expand" : "Collapse",
        },
      });
      chevron.addEventListener("click", (event) => {
        event.stopPropagation();
        this.state = navigation.toggleFold(this.state, node.ephemeralKey);
        this.render(this.host.getDocument()!);
      });
    } else {
      fold.createDiv({ cls: "nmm-outline-dot" });
    }

    const label = main.createDiv({ cls: "nmm-outline-label" });
    if (node.depth === 0) label.addClass("nmm-outline-root-label");
    this.renderLabel(label, node);

    if (node.bodyRanges.length > 0) {
      const body = main.createDiv({ cls: "nmm-outline-body-inline" });
      const source = this.host.getDocument()?.source ?? "";
      for (const range of node.bodyRanges) {
        body.createDiv({ cls: "nmm-outline-body", text: source.slice(range.from, range.to) });
      }
    }
  }

  /** Display rendering of the raw label (§8.4). */
  private renderLabel(labelEl: HTMLElement, node: MindmapNode): void {
    if (node.labelRaw === "") {
      labelEl.createSpan({ cls: "nmm-outline-empty-hint", text: "…" });
      return;
    }
    for (const segment of parseLabel(node.labelRaw)) {
      this.renderSegment(labelEl, segment);
    }
  }

  private renderSegment(labelEl: HTMLElement, segment: LabelSegment): void {
    if (segment.kind === "text") {
      labelEl.createSpan({ cls: "nmm-outline-text", text: labelToEditor(segment.text) });
      return;
    }
    if (segment.kind === "wikilink") {
      const link = labelEl.createEl("a", {
        cls: "nmm-outline-link internal-link",
        text: segment.alias ?? segment.target,
        attr: {
          "data-href": segment.target,
          href: "#",
          "aria-label": `Open ${segment.target}`,
        },
      });
      link.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.host.openLink(segment.target, segment.alias);
      });
      return;
    }
    // Embed (§8.4): image preview when resolvable, compact state otherwise.
    const embed = labelEl.createSpan({ cls: "nmm-outline-embed" });
    const resolved = this.resolveEmbed(segment.target);
    if (resolved?.kind === "image") {
      embed.createEl("img", {
        cls: "nmm-outline-image",
        attr: {
          src: resolved.url,
          alt: segment.target,
          ...(segment.size?.width ? { width: String(segment.size.width) } : {}),
          ...(segment.size?.height ? { height: String(segment.size.height) } : {}),
        },
      });
    } else if (resolved) {
      const chip = embed.createEl("a", {
        cls: "nmm-outline-embed-chip internal-link",
        attr: { href: "#", "data-href": segment.target, "aria-label": `Open ${segment.target}` },
      });
      setIcon(chip.createSpan({ cls: "nmm-outline-embed-chip-icon" }), "file-text");
      chip.createSpan({ cls: "nmm-outline-embed-chip-label", text: segment.target });
      chip.addEventListener("click", (event) => {
        event.preventDefault();
        event.stopPropagation();
        this.host.openLink(segment.target);
      });
    } else {
      const missing = embed.createSpan({
        cls: "nmm-outline-embed-missing",
        attr: { title: "Attachment not found" },
      });
      setIcon(missing.createSpan({ cls: "nmm-outline-embed-chip-icon" }), "file-x");
      missing.createSpan({ cls: "nmm-outline-embed-chip-label", text: segment.target });
    }
  }

  private resolveEmbed(target: string): { kind: "image" | "file"; url: string } | null {
    // The host's app link resolution is injected in M3 wiring; renderer
    // tests override this. Doubled braces are literal in labels.
    const resolver = this.embedResolver;
    return resolver ? resolver(target) : null;
  }

  embedResolver: ((target: string) => { kind: "image" | "file"; url: string } | null) | null = null;

  // -- Inline editor (§8.2) ------------------------------------------------------

  beginEdit(key: string, document: MindmapDocument): void {
    if (this.editingKey !== null) this.commitEdit("none");
    const live = this.host.getDocument() ?? document;
    const node = findNodeByKey(live.root, key);
    const row = this.rowByKey(key);
    if (!node || !row) return;
    this.editingKey = key;
    row.setAttribute("aria-editing", "true");

    const labelEl = row.querySelector(":scope > .nmm-outline-row-main .nmm-outline-label");
    if (!labelEl) return;
    const raw = labelEl.textContent ?? "";
    void raw;
    labelEl.empty();
    const input = labelEl.createEl("textarea", {
      cls: "nmm-outline-editor",
      attr: {
        rows: "1",
        wrap: "soft",
        "aria-label": "Edit node label",
        "data-raw": node.labelRaw,
      },
    });
    input.value = labelToEditor(node.labelRaw);
    this.syncOutlineEditor(labelEl, input, node.depth);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);

    const commit = (): void => {
      this.commitEdit("none");
    };
    input.addEventListener("blur", commit);
    input.addEventListener("input", () => this.syncOutlineEditor(labelEl, input, node.depth));
    // FR-010: wiki suggestions attach to the editor input.
    new LinkSuggest(this.host.app, input);
    input.addEventListener("keydown", (event) => {
      event.stopPropagation();
      if (event.key === "Enter" && event.shiftKey) {
        event.preventDefault();
        insertEditorNewline(input);
        return;
      }
      if (event.key === "Enter") {
        event.preventDefault();
        this.commitEdit("sibling");
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.cancelEdit();
        this.render(live, this.host.getSelectionKey());
      } else if (event.key === "Tab") {
        event.preventDefault();
        this.commitEdit("child");
      }
    });
  }

  private syncOutlineEditor(labelEl: Element, editor: HTMLTextAreaElement, depth: number): void {
    if (labelEl instanceof HTMLElement) labelEl.style.width = "";
    const cap = Math.max(48, labelEl.clientWidth || 640);
    const box = measureOutlineEditingBox(editor.value, depth, cap);
    editor.style.width = `${Math.min(box.width, cap)}px`;
    editor.style.height = `${box.height}px`;
  }

  private editorInput(key: string): HTMLTextAreaElement | null {
    const row = this.rowByKey(key);
    const input = row?.querySelector(":scope > .nmm-outline-row-main .nmm-outline-editor");
    return input instanceof HTMLTextAreaElement ? input : null;
  }

  private restoreRowLabel(key: string, document: MindmapDocument): void {
    const node = findNodeByKey(document.root, key);
    const row = this.rowByKey(key);
    const label = row?.querySelector(":scope > .nmm-outline-row-main .nmm-outline-label");
    if (!node || !(label instanceof HTMLElement)) return;
    row?.removeAttribute("aria-editing");
    label.style.width = "";
    label.empty();
    this.renderLabel(label, node);
  }

  private commitEdit(after: "sibling" | "child" | "none"): void {
    const key = this.editingKey;
    if (key === null) return;
    const input = this.editorInput(key);
    this.editingKey = null;
    if (!input) return;
    const value = editorToLabel(input.value);
    const document = this.host.getDocument();
    if (!document) return;
    const node = findNodeByKey(document.root, key);
    if (!node) return;

    if (value === "") {
      // Empty label on a new node removes it (§8.2 Backspace rule).
      if (node.labelRaw === "" && node.depth > 0) {
        this.host.applyCommand({ type: "delete", nodeKey: key });
      } else {
        this.render(document, key);
      }
      return;
    }
    const parent = findParent(document.root, key);
    const ordinal = parent
      ? parent.children.findIndex((child) => child.ephemeralKey === key)
      : 0;
    if (value !== node.labelRaw) {
      this.host.applyCommand({ type: "rename", nodeKey: key, labelRaw: value });
    } else if (after === "none") {
      this.restoreRowLabel(key, document);
      return;
    }
    if (after === "none") return;
    const live = this.host.getDocument();
    if (!live) return;
    const follow = this.resolveAfterCommit(live.root, node, parent, ordinal, value);
    if (!follow) return;
    if (after === "sibling" && follow.depth > 0) {
      this.host.applyCommand({
        type: "insertSibling",
        nodeKey: follow.ephemeralKey,
        position: "after",
        labelRaw: "",
      });
    } else if (after === "child") {
      this.host.applyCommand({ type: "insertChild", nodeKey: follow.ephemeralKey, labelRaw: "" });
    }
  }

  /** Rename changes the ephemeral key; map back by parent + sibling ordinal. */
  private resolveAfterCommit(
    root: MindmapNode,
    previous: MindmapNode,
    parent: MindmapNode | undefined,
    ordinal: number,
    value: string,
  ): MindmapNode | undefined {
    const selected = this.host.getSelectionKey();
    const byKey = findNodeByKey(root, selected ?? null);
    if (byKey) return byKey;
    if (!parent) return root;
    const liveParent = flattenTree(root).find(
      (n) => n.labelRaw === parent.labelRaw && n.depth === parent.depth,
    );
    const sibling = liveParent?.children[ordinal];
    if (sibling) return sibling;
    return flattenTree(root).find((n) => n.labelRaw === value && n.depth === previous.depth);
  }

  cancelEdit(): void {
    if (this.editingKey !== null) {
      this.rowByKey(this.editingKey)?.removeAttribute("aria-editing");
    }
    this.editingKey = null;
  }

  // -- Drag reorder/reparent (hit-test the label row, not the nested subtree) --

  private attachDrag(row: HTMLElement, node: MindmapNode, document: MindmapDocument): void {
    const main = row.querySelector(".nmm-outline-row-main");
    if (!(main instanceof HTMLElement)) return;
    const handle = main.querySelector(".nmm-outline-drag");
    if (handle instanceof HTMLElement) {
      handle.setAttribute("draggable", "true");
      handle.addEventListener("dragstart", (event) => {
        this.draggingKey = node.ephemeralKey;
        row.addClass("is-dragging");
        event.dataTransfer?.setData("text/plain", node.ephemeralKey);
        if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
      });
    }
    // Tests and label-row drops dispatch on the main row, not the nested subtree.
    main.addEventListener("dragstart", (event) => {
      this.draggingKey = node.ephemeralKey;
      row.addClass("is-dragging");
      event.dataTransfer?.setData("text/plain", node.ephemeralKey);
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    });
    const endDrag = (): void => {
      row.removeClass("is-dragging");
      this.draggingKey = null;
      this.dropIndicator = null;
      this.clearDropIndicators();
    };
    row.addEventListener("dragend", endDrag);
    main.addEventListener("dragend", endDrag);
    main.addEventListener("dragover", (event) => {
      if (!this.draggingKey || this.draggingKey === node.ephemeralKey) return;
      const zone = this.zoneFor(main, node, event);
      if (!zone || this.isInvalidDrop(this.draggingKey, node, document, zone)) return;
      event.preventDefault();
      this.showDropIndicator(node.ephemeralKey, zone, main);
    });
    main.addEventListener("drop", (event) => {
      event.preventDefault();
      const zone = this.zoneFor(main, node, event);
      const sourceKey = this.draggingKey;
      this.clearDropIndicators();
      this.draggingKey = null;
      if (!zone || !sourceKey || this.isInvalidDrop(sourceKey, node, document, zone)) return;
      this.host.applyCommand({
        type: "move",
        nodeKey: sourceKey,
        targetKey: node.ephemeralKey,
        zone,
      });
    });
  }

  private isInvalidDrop(
    sourceKey: string,
    target: MindmapNode,
    document: MindmapDocument,
    zone: "before" | "after" | "child",
  ): boolean {
    if (sourceKey === target.ephemeralKey) return true;
    if (target.depth === 0 && zone !== "child") return true;
    const source = findNodeByKey(document.root, sourceKey);
    if (!source) return true;
    return flattenTree(source).some(
      (node) => node !== source && node.ephemeralKey === target.ephemeralKey,
    );
  }

  private zoneFor(
    main: HTMLElement,
    node: MindmapNode,
    event: DragEvent,
  ): "before" | "after" | "child" | null {
    if (node.depth === 0) return "child";
    const rect = main.getBoundingClientRect();
    const y = event.clientY;
    const pad = rect.height / 4;
    if (y < rect.top + pad) return "before";
    if (y > rect.bottom - pad) return "after";
    return "child";
  }

  private ensureDropLine(): HTMLElement {
    const outline = this.containerEl.querySelector(".nmm-outline");
    let line = this.containerEl.querySelector(".nmm-outline-drop-line");
    if (!(line instanceof HTMLElement) && outline instanceof HTMLElement) {
      line = outline.createDiv({
        cls: "nmm-outline-drop-line",
        attr: { "aria-hidden": "true" },
      });
    }
    return line as HTMLElement;
  }

  private showDropIndicator(key: string, zone: "before" | "after" | "child", main: HTMLElement): void {
    if (
      this.dropIndicator &&
      this.dropIndicator.key === key &&
      this.dropIndicator.zone === zone
    ) {
      return;
    }
    this.clearDropIndicators();
    this.dropIndicator = { key, zone };
    main.addClass(
      zone === "before" ? "is-drop-before" : zone === "after" ? "is-drop-after" : "is-drop-child",
    );
    const line = this.ensureDropLine();
    if (!line) return;
    const outline = this.containerEl.querySelector(".nmm-outline");
    if (!(outline instanceof HTMLElement)) return;
    const origin = outline.getBoundingClientRect();
    const rect = main.getBoundingClientRect();
    const indentRaw = getComputedStyle(outline).getPropertyValue("--nmm-outline-indent");
    const indent = zone === "child" ? Number.parseFloat(indentRaw) || 20 : 0;
    const zoom = this.zoom || 1;
    line.toggleClass("is-visible", true);
    line.style.setProperty("--nmm-drop-left", `${(rect.left - origin.left) / zoom + indent}px`);
    line.style.setProperty("--nmm-drop-width", `${Math.max(24, (rect.width - indent) / zoom)}px`);
    line.style.setProperty(
      "--nmm-drop-top",
      `${((zone === "before" ? rect.top : rect.bottom) - origin.top) / zoom - 1}px`,
    );
    line.setAttribute("data-zone", zone);
    line.setAttribute("data-target", key);
  }

  private clearDropIndicators(): void {
    for (const cls of ["is-drop-before", "is-drop-after", "is-drop-child"]) {
      for (const el of Array.from(this.containerEl.querySelectorAll(`.${cls}`))) {
        (el as HTMLElement).removeClass(cls);
      }
    }
    const line = this.containerEl.querySelector(".nmm-outline-drop-line");
    if (line instanceof HTMLElement) {
      line.removeClass("is-visible");
      line.removeAttribute("data-zone");
      line.removeAttribute("data-target");
    }
  }

  private syncSelection(): void {
    for (const row of Array.from(this.containerEl.querySelectorAll(".nmm-outline-row"))) {
      const el = row as HTMLElement;
      const selected = el.getAttribute("data-key") === this.state.selectedKey;
      el.toggleClass("is-selected", selected);
      el.setAttribute("tabindex", selected ? "0" : "-1");
    }
  }

  /** Re-renders after external fold-all/unfold-all requests. */
  foldAll(document: MindmapDocument): void {
    this.state = navigation.foldAll(this.state, document.root);
  }

  unfoldAll(): void {
    this.state = navigation.unfoldAll(this.state);
  }

  selectFirst(document: MindmapDocument): void {
    const nodes = flattenTree(document.root);
    if (nodes.length > 0) this.state.selectedKey = nodes[0].ephemeralKey;
  }
}

function countDescendants(node: MindmapNode): number {
  return flattenTree(node).length - 1;
}

function cssEscape(value: string): string {
  return value.replace(/["\\]/g, "\\$&");
}
