/**
 * Mind-map renderer (design spec §8.3, UI spec §4).
 *
 * Renders layout nodes as DOM cards over an SVG edge layer inside a
 * transform container. Pan/zoom mutates only that container's transform
 * (§10.1). Structure edits flow through the host's transaction bridge;
 * the map re-layouts automatically and manual coordinates never persist.
 */
import type { MindmapDocument } from "@/markdown/types";
import type { TreeCommand } from "@/model/commands";
import { findNodeByKey, flattenTree } from "@/model/ephemeral-key";
import { isDescendant } from "@/markdown/tree-ops";
import { parseLabel } from "@/markdown/inline";
import { layoutMap, edgePath, measureEditingBox, type MapLayout, type LayoutNode } from "./layout";
import { setIcon } from "obsidian";
import { wheelZoomFactor } from "@/shared/camera";
import { editorToLabel, insertEditorNewline, labelToEditor } from "@/markdown/label-breaks";

export interface MapHost {
  applyCommand(command: TreeCommand): boolean;
  getDocument(): MindmapDocument | null;
  getSelectionKey(): string | undefined;
  openLink(target: string, alias?: string): void;
  resolveEmbed(target: string): { kind: "image" | "file"; url: string } | null;
  readonly reducedMotion: boolean;
  /** Notified after every camera change so hosts can sync a readout. */
  onTransformChange?(zoom: number): void;
}

export interface Transform {
  x: number;
  y: number;
  zoom: number;
}

const FIT_PADDING = 48;
const FIT_MIN = 0.25;
const FIT_MAX = 1.6;
const ZOOM_MIN = 0.2;
const ZOOM_MAX = 2.5;

export class MapRenderer {
  private containerEl: HTMLElement;
  private host: MapHost;
  private transform: Transform = { x: 0, y: 0, zoom: 1 };
  private selectedKey: string | null = null;
  private folded = new Set<string>();
  private pointerMode: "select" | "pan" = "select";
  private layout: MapLayout | null = null;
  private transformEl: HTMLElement | null = null;
  private editingKey: string | null = null;
  private draggingKey: string | null = null;
  private panState: { startX: number; startY: number; baseX: number; baseY: number } | null = null;

  constructor(containerEl: HTMLElement, host: MapHost) {
    this.containerEl = containerEl;
    this.host = host;
  }

  getTransform(): Transform {
    return { ...this.transform };
  }

  getSelectionKey(): string | null {
    return this.selectedKey;
  }

  getFoldedKeys(): string[] {
    return Array.from(this.folded);
  }

  /** §6.2 tool-rail actions, shared with the keyboard matrix. */
  toolInsertSibling(document: MindmapDocument): void {
    const node = this.selectedKey ? findNodeByKey(document.root, this.selectedKey) : undefined;
    if (!node) return;
    if (node.depth === 0) {
      this.host.applyCommand({ type: "insertChild", nodeKey: node.ephemeralKey, labelRaw: "" });
    } else {
      this.host.applyCommand({ type: "insertSibling", nodeKey: node.ephemeralKey, position: "after", labelRaw: "" });
    }
  }

  toolInsertChild(document: MindmapDocument): void {
    const node = this.selectedKey ? findNodeByKey(document.root, this.selectedKey) : undefined;
    if (node) this.host.applyCommand({ type: "insertChild", nodeKey: node.ephemeralKey, labelRaw: "" });
  }

  setPointerMode(mode: "select" | "pan"): void {
    this.pointerMode = mode;
    const canvas = this.containerEl.querySelector(".nmm-map-canvas");
    if (canvas) canvas.classList.toggle("is-pan-mode", mode === "pan");
  }

  getPointerMode(): "select" | "pan" {
    return this.pointerMode;
  }

  /** Restores persisted view state (fold set + camera). §6.1 */
  restoreState(folded: string[], transform: Transform | null, document: MindmapDocument): void {
    if (folded.length > 0) {
      this.folded = new Set(folded);
      this.render(document);
    }
    if (transform) this.setTransform(transform);
    else this.fitToView();
  }

  allFolded(): boolean {
    if (!this.layout) return false;
    // The root cannot fold; only branches count.
    return this.layout.nodes
      .filter((n) => n.depth > 0)
      .every((n) => n.childCount === 0 || n.folded);
  }

  zoomTo(scale: number): void {
    const center = this.viewportCenter();
    const applied = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, scale)) / this.transform.zoom;
    this.setTransform({
      zoom: this.transform.zoom * applied,
      x: center.x - (center.x - this.transform.x) * applied,
      y: center.y - (center.y - this.transform.y) * applied,
    });
  }

  setTransform(transform: Transform): void {
    this.transform = {
      x: transform.x,
      y: transform.y,
      zoom: Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, transform.zoom)),
    };
    this.applyTransform();
    this.host.onTransformChange?.(this.transform.zoom);
  }

  render(document: MindmapDocument, restoredSelection?: string): void {
    if (restoredSelection) this.selectedKey = restoredSelection;
    this.layout = layoutMap(document.root, this.folded);
    this.containerEl.empty();

    const canvas = this.containerEl.createDiv({ cls: "nmm-map-canvas", attr: { "data-testid": "nmm-map-canvas" } });
    const transformEl = canvas.createDiv({ cls: "nmm-map-world" });
    this.transformEl = transformEl;

    const svg = createSvg("svg");
    svg.setAttribute("class", "nmm-map-edges");
    transformEl.appendChild(svg);
    this.drawEdges(svg);
    this.drawNodes(transformEl, document);

    canvas.addEventListener("keydown", (event) => this.onKeyDown(event, document));
    canvas.addEventListener("wheel", (event) => this.onWheel(event), { passive: false });
    canvas.addEventListener("pointerdown", (event) => this.beginPan(event));
    canvas.addEventListener("pointermove", (event) => this.movePan(event));
    canvas.addEventListener("pointerup", () => this.endPan());
    this.applyTransform();
    if (restoredSelection) {
      const node = flattenTree(document.root).find((n) => n.ephemeralKey === restoredSelection);
      if (node?.labelRaw === "") this.beginEdit(restoredSelection, document);
    }
  }

  // -- Transform ---------------------------------------------------------------

  private applyTransform(): void {
    if (!this.transformEl) return;
    const { x, y, zoom } = this.transform;
    this.transformEl.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  }

  /** §4.2: fit keeps 48 px padding and clamps scale to 0.25–1.6. */
  fitToView(): void {
    if (!this.layout) return;
    const rect = this.containerEl.getBoundingClientRect();
    const width = Math.max(1, rect.width);
    const height = Math.max(1, rect.height);
    const { minX, minY, maxX, maxY } = this.layout.bounds;
    const scale = Math.min(
      FIT_MAX,
      Math.max(FIT_MIN, Math.min((width - FIT_PADDING * 2) / (maxX - minX), (height - FIT_PADDING * 2) / (maxY - minY))),
    );
    this.setTransform({
      x: width / 2 - ((minX + maxX) / 2) * scale,
      y: height / 2 - ((minY + maxY) / 2) * scale,
      zoom: scale,
    });
  }

  zoomBy(delta: number, origin?: { x: number; y: number }): void {
    const focus = origin ?? this.viewportCenter();
    const next = this.transform.zoom * delta;
    const clamped = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, next));
    const applied = clamped / this.transform.zoom;
    this.setTransform({
      zoom: clamped,
      x: focus.x - (focus.x - this.transform.x) * applied,
      y: focus.y - (focus.y - this.transform.y) * applied,
    });
  }

  private viewportCenter(): { x: number; y: number } {
    const rect = this.containerEl.getBoundingClientRect();
    return { x: rect.width / 2, y: rect.height / 2 };
  }

  private onWheel(event: WheelEvent): void {
    event.preventDefault();
    if (event.ctrlKey || event.metaKey) {
      const rect = this.containerEl.getBoundingClientRect();
      this.zoomBy(wheelZoomFactor(event.deltaY), {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      });
    } else {
      this.setTransform({
        ...this.transform,
        x: this.transform.x - event.deltaX,
        y: this.transform.y - event.deltaY,
      });
    }
  }

  private beginPan(event: PointerEvent): void {
    // Pan mode drags the canvas from anywhere, including node cards.
    if (this.pointerMode === "select") {
      if (event.target instanceof Element && event.target.closest(".nmm-map-node")) return;
      if (event.target instanceof Element && event.target.closest(".nmm-map-fold")) return;
    }
    this.panState = {
      startX: event.clientX,
      startY: event.clientY,
      baseX: this.transform.x,
      baseY: this.transform.y,
    };
  }

  private movePan(event: PointerEvent): void {
    if (!this.panState) return;
    this.setTransform({
      ...this.transform,
      x: this.panState.baseX + (event.clientX - this.panState.startX),
      y: this.panState.baseY + (event.clientY - this.panState.startY),
    });
  }

  private endPan(): void {
    this.panState = null;
  }

  // -- Drawing -----------------------------------------------------------------

  private drawEdges(svg: SVGElement): void {
    if (!this.layout) return;
    for (const edge of this.layout.edges) {
      const path = createSvg("path");
      // Root segments (depth 1) depart steeply so the fan-out sweeps
      // away from the card immediately instead of bundling into a cable.
      path.setAttribute("d", edgePath(edge.from, edge.to, edge.depth === 1 ? 1 : 0));
      path.setAttribute("class", `nmm-map-edge nmm-branch-${edge.branchIndex % 10}`);
      path.setAttribute("data-depth", String(edge.depth));
      path.setAttribute("data-key", edge.key);
      svg.appendChild(path);
    }
  }

  private drawNodes(world: HTMLElement, document: MindmapDocument): void {
    if (!this.layout) return;
    for (const node of this.layout.nodes) {
      const card = world.createDiv({
        cls: `nmm-map-node nmm-map-depth-${Math.min(node.depth, 2)} nmm-branch-${node.branchIndex % 10}`,
        attr: {
          "data-key": node.key,
          "data-depth": String(node.depth),
          role: "treeitem",
          "aria-level": String(node.depth + 1),
          "aria-label": `${node.label || "empty"}; depth ${node.depth}; ${node.childCount} children${node.folded ? "; folded" : ""}`,
          "aria-expanded": node.childCount > 0 ? String(!node.folded) : "false",
          tabindex: this.selectedKey === node.key ? "0" : "-1",
        },
      });
      if (this.selectedKey === node.key) card.addClass("is-selected");
      this.applyNodeBox(card, node);
      card.addEventListener("click", () => {
        this.selectedKey = node.key;
        this.syncSelection();
      });
      card.addEventListener("dblclick", () => this.beginEdit(node.key, document));
      if (node.depth > 0) this.attachNodeDrag(card, node);
      this.renderCardContent(card, node);

      if (node.childCount > 0) {
        const fold = card.createDiv({
          cls: `nmm-map-fold${node.folded ? " is-folded" : ""}`,
          attr: {
            "aria-label": node.folded ? `Unfold ${node.childCount} children` : `Fold ${node.childCount} children`,
          },
        });
        fold.createSpan({ text: node.folded ? `+${node.childCount}` : "–" });
        fold.addEventListener("click", (event) => {
          event.stopPropagation();
          this.toggleFold(node.key, document);
        });
      }
    }
  }

  private applyNodeBox(card: HTMLElement, node: LayoutNode): void {
    card.style.left = `${node.x - node.box.width / 2}px`;
    card.style.top = `${node.y - node.box.height / 2}px`;
    card.style.width = `${node.box.width}px`;
    card.style.height = `${node.box.height}px`;
  }

  /** Reposition existing cards and redraw edges without destroying the editor. */
  private applyLiveLayout(): void {
    if (!this.layout) return;
    for (const node of this.layout.nodes) {
      const card = this.containerEl.querySelector<HTMLElement>(`.nmm-map-node[data-key="${node.key}"]`);
      if (card) this.applyNodeBox(card, node);
    }
    const svg = this.transformEl?.querySelector("svg.nmm-map-edges");
    if (svg instanceof SVGElement) {
      svg.replaceChildren();
      this.drawEdges(svg);
    }
  }

  private renderCardContent(card: HTMLElement, node: LayoutNode): void {
    const label = card.createDiv({ cls: "nmm-map-label" });
    if (node.label === "") {
      label.createSpan({ cls: "nmm-map-empty-hint", text: "…" });
    } else {
      for (const segment of parseLabel(node.label)) {
        if (segment.kind === "text") {
          label.createSpan({ cls: "nmm-map-text", text: labelToEditor(segment.text) });
        } else if (segment.kind === "wikilink") {
          const link = label.createEl("a", {
            cls: "nmm-map-link internal-link",
            text: segment.alias ?? segment.target,
            attr: { "data-href": segment.target, href: "#" },
          });
          link.addEventListener("click", (event) => {
            event.preventDefault();
            event.stopPropagation();
            this.host.openLink(segment.target, segment.alias);
          });
        }
      }
    }
    // §8.4: first embed renders inline — image thumbnail ≤ 96 × 72 px,
    // note/file embeds as an openable chip, unresolved targets as a
    // missing chip; extra embeds collapse to a +N badge.
    if (node.imageCount > 0) {
      const embed = parseLabel(node.label).find((s) => s.kind === "embed");
      const resolved = embed && embed.kind === "embed" ? this.host.resolveEmbed(embed.target) : null;
      const thumbs = label.createDiv({ cls: "nmm-map-thumbs" });
      if (resolved?.kind === "image") {
        thumbs.createEl("img", {
          cls: "nmm-map-thumb",
          attr: { src: resolved.url, alt: embed && embed.kind === "embed" ? embed.target : "", loading: "lazy" },
        });
      } else if (resolved) {
        const target = embed && embed.kind === "embed" ? embed.target : "";
        const chip = thumbs.createEl("a", {
          cls: "nmm-map-embed-chip internal-link",
          attr: { href: "#", "data-href": target, "aria-label": "Open " + target },
        });
        setIcon(chip.createSpan({ cls: "nmm-map-embed-chip-icon" }), "file-text");
        chip.createSpan({ cls: "nmm-map-embed-chip-label", text: target });
        chip.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopPropagation();
          this.host.openLink(target);
        });
      } else {
        const target = embed && embed.kind === "embed" ? embed.target : "";
        thumbs.createDiv({ cls: "nmm-map-thumb-missing", text: "🖼 " + target });
      }
      if (node.imageCount > 1) {
        thumbs.createSpan({ cls: "nmm-map-thumb-more", text: `+${node.imageCount - 1}` });
      }
    }
  }

  // -- Keyboard (§8.3) ---------------------------------------------------------

  private onKeyDown(event: KeyboardEvent, document: MindmapDocument): void {
    if (this.editingKey !== null) return;
    const node = this.selectedKey ? findNodeByKey(document.root, this.selectedKey) : undefined;

    switch (event.key) {
      case "ArrowDown":
      case "ArrowUp":
      case "ArrowLeft":
      case "ArrowRight": {
        event.preventDefault();
        const next = this.nearestInDirection(document, event.key);
        if (next) {
          this.selectedKey = next;
          this.syncSelection();
          this.focusNode(next);
        }
        return;
      }
      case " ":
        event.preventDefault();
        if (node && node.children.length > 0) this.toggleFold(node.ephemeralKey, document);
        return;
      case "Enter":
        event.preventDefault();
        if (!node) return;
        if (node.depth === 0) {
          this.host.applyCommand({ type: "insertChild", nodeKey: node.ephemeralKey, labelRaw: "" });
        } else {
          this.host.applyCommand({ type: "insertSibling", nodeKey: node.ephemeralKey, position: "after", labelRaw: "" });
        }
        return;
      case "Tab":
        event.preventDefault();
        if (node) this.host.applyCommand({ type: "insertChild", nodeKey: node.ephemeralKey, labelRaw: "" });
        return;
      case "F2":
        event.preventDefault();
        if (node) this.beginEdit(node.ephemeralKey, document);
        return;
      case "Backspace":
      case "Delete": {
        event.preventDefault();
        if (!node || node.depth === 0) return;
        if (node.children.length === 0 || node.labelRaw === "") {
          this.host.applyCommand({ type: "delete", nodeKey: node.ephemeralKey });
          return;
        }
        const confirmed = this.containerEl.ownerDocument.defaultView?.confirm(
          `Delete "${node.labelRaw || "(empty)"}" and its ${flattenTree(node).length - 1} descendant(s)?`,
        );
        if (confirmed) this.host.applyCommand({ type: "delete", nodeKey: node.ephemeralKey });
        return;
      }
      default:
        return;
    }
  }

  /** Nearest visible node center in the given direction (§8.3). */
  private nearestInDirection(document: MindmapDocument, key: string): string | null {
    if (!this.layout || !this.selectedKey) return null;
    const current = this.layout.nodes.find((n) => n.key === this.selectedKey);
    if (!current) return null;
    let best: { key: string; score: number } | null = null;
    for (const candidate of this.layout.nodes) {
      if (candidate.key === this.selectedKey) continue;
      const dx = candidate.x - current.x;
      const dy = candidate.y - current.y;
      let primary: number;
      let secondary: number;
      if (key === "ArrowRight") {
        [primary, secondary] = [dx, Math.abs(dy)];
      } else if (key === "ArrowLeft") {
        [primary, secondary] = [-dx, Math.abs(dy)];
      } else if (key === "ArrowDown") {
        [primary, secondary] = [dy, Math.abs(dx)];
      } else {
        [primary, secondary] = [-dy, Math.abs(dx)];
      }
      if (primary <= 2) continue; // must clearly move in that direction
      const score = primary + secondary * 2.5;
      if (!best || score < best.score) best = { key: candidate.key, score };
    }
    void document;
    return best?.key ?? null;
  }

  private toggleFold(key: string, document: MindmapDocument): void {
    if (this.folded.has(key)) this.folded.delete(key);
    else this.folded.add(key);
    this.render(document);
  }

  private focusNode(key: string | null): void {
    if (!key) return;
    const el = this.containerEl.querySelector<HTMLElement>(`.nmm-map-node[data-key="${key}"]`);
    if (el) el.focus();
  }

  // -- Editing -----------------------------------------------------------------

  beginEdit(key: string, document: MindmapDocument): void {
    if (this.editingKey !== null) this.commitEdit("none");
    const node = findNodeByKey(document.root, key);
    const card = this.containerEl.querySelector<HTMLElement>(`.nmm-map-node[data-key="${key}"]`);
    const label = card?.querySelector(".nmm-map-label");
    if (!node || !card || !(label instanceof HTMLElement)) return;
    this.editingKey = key;
    card.setAttribute("aria-editing", "true");
    card.setAttribute("draggable", "false");
    label.empty();
    const input = label.createEl("textarea", {
      cls: "nmm-map-editor",
      attr: { rows: "1", wrap: "soft", "aria-label": "Edit node label" },
    });
    input.value = labelToEditor(node.labelRaw);
    this.syncEditorBox(card, input, node.depth);
    input.focus();
    input.setSelectionRange(input.value.length, input.value.length);
    // Blur/click-away must not insert, same as Outline. Enter/Tab still create.
    input.addEventListener("blur", () => this.commitEdit("none"));
    input.addEventListener("input", () => this.syncEditorBox(card, input, node.depth));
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
      } else if (event.key === "Tab") {
        event.preventDefault();
        this.commitEdit("child");
      } else if (event.key === "Escape") {
        event.preventDefault();
        this.editingKey = null;
        this.render(document, this.host.getSelectionKey());
      }
    });
  }

  /** Grow the active card and shift neighbors so wrapped lines keep a clear gap. */
  private syncEditorBox(card: HTMLElement, editor: HTMLTextAreaElement, depth: number): void {
    const document = this.host.getDocument();
    if (document && this.editingKey) {
      this.layout = layoutMap(document.root, this.folded, {
        labelOverrides: { [this.editingKey]: editor.value },
      });
      this.applyLiveLayout();
    }
    const laid = this.layout?.nodes.find((n) => n.key === this.editingKey);
    const box = laid?.box ?? measureEditingBox(editor.value, depth);
    editor.style.height = `${box.height}px`;
    card.style.width = `${box.width}px`;
    card.style.height = `${box.height}px`;
    if (laid) this.applyNodeBox(card, { ...laid, box });
  }

  private commitEdit(after: "none" | "sibling" | "child"): void {
    const key = this.editingKey;
    if (key === null) return;
    this.editingKey = null;
    const input = this.containerEl.querySelector<HTMLTextAreaElement>(".nmm-map-editor");
    const document = this.host.getDocument();
    if (!input || !document) return;
    const node = findNodeByKey(document.root, key);
    if (!node) return;
    const value = editorToLabel(input.value);
    if (value === "") {
      if (node.labelRaw === "" && node.depth > 0) {
        this.host.applyCommand({ type: "delete", nodeKey: key });
      } else {
        this.render(document, key);
      }
      return;
    }
    if (value !== node.labelRaw) {
      this.host.applyCommand({ type: "rename", nodeKey: key, labelRaw: value });
    } else if (after === "none") {
      this.render(document, key);
      return;
    }
    if (after === "none") return;
    if (after === "sibling" && node.depth > 0) {
      this.host.applyCommand({ type: "insertSibling", nodeKey: key, position: "after", labelRaw: "" });
    } else if (after === "child") {
      this.host.applyCommand({ type: "insertChild", nodeKey: key, labelRaw: "" });
    }
  }

  // -- Node drag with zones (§8.3) ---------------------------------------------

  private attachNodeDrag(card: HTMLElement, node: LayoutNode): void {
    card.setAttribute("draggable", "true");
    card.addEventListener("dragstart", (event) => {
      if (this.pointerMode === "pan") {
        event.preventDefault();
        return;
      }
      if (event.target instanceof Element && event.target.closest(".nmm-map-node") !== card) return;
      this.draggingKey = node.key;
      card.addClass("is-dragging");
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
    });
    card.addEventListener("dragend", () => {
      card.removeClass("is-dragging");
      this.draggingKey = null;
      this.clearDropZones();
    });
    card.addEventListener("dragover", (event) => {
      if (event.target instanceof Element && event.target.closest(".nmm-map-node") !== card) return;
      if (!this.draggingKey || this.draggingKey === node.key) return;
      const zone = this.zoneFor(card, event);
      event.preventDefault();
      this.showDropZone(node.key, zone);
    });
    card.addEventListener("drop", (event) => {
      if (event.target instanceof Element && event.target.closest(".nmm-map-node") !== card) return;
      event.preventDefault();
      const zone = this.zoneFor(card, event);
      const sourceKey = this.draggingKey;
      this.clearDropZones();
      this.draggingKey = null;
      if (!zone || !sourceKey) return;
      const document = this.host.getDocument();
      const source = document ? findNodeByKey(document.root, sourceKey) : undefined;
      const target = document ? findNodeByKey(document.root, node.key) : undefined;
      if (source && target && isDescendant(source, target)) {
        // §8.3: rejected with a shake; no source change.
        card.addClass("is-drop-invalid");
        if (!this.host.reducedMotion) {
          this.containerEl.ownerDocument.defaultView?.setTimeout(() => card.removeClass("is-drop-invalid"), 300);
        }
        return;
      }
      this.host.applyCommand({ type: "move", nodeKey: sourceKey, targetKey: node.key, zone });
    });
  }

  private zoneFor(card: HTMLElement, event: DragEvent): "before" | "after" | "child" {
    const rect = card.getBoundingClientRect();
    const along = event.clientX; // horizontal map flow
    if (along < rect.left + rect.width / 4) return "before";
    if (along > rect.right - rect.width / 4) return "after";
    return "child";
  }

  private showDropZone(key: string, zone: "before" | "after" | "child"): void {
    this.clearDropZones();
    const card = this.containerEl.querySelector(`.nmm-map-node[data-key="${key}"]`);
    card?.addClass(`is-drop-${zone}`);
  }

  private clearDropZones(): void {
    for (const cls of ["is-drop-before", "is-drop-after", "is-drop-child", "is-drop-invalid"]) {
      for (const el of Array.from(this.containerEl.querySelectorAll(`.${cls}`))) {
        (el as HTMLElement).removeClass(cls);
      }
    }
  }

  private syncSelection(): void {
    for (const card of Array.from(this.containerEl.querySelectorAll(".nmm-map-node"))) {
      const el = card as HTMLElement;
      const selected = el.getAttribute("data-key") === this.selectedKey;
      el.toggleClass("is-selected", selected);
      el.setAttribute("tabindex", selected ? "0" : "-1");
    }
  }

  foldAll(document: MindmapDocument): void {
    // Folding the root would hide the entire map; exclude it.
    this.folded = new Set(
      flattenTree(document.root)
        .filter((n) => n.depth > 0 && n.children.length > 0)
        .map((n) => n.ephemeralKey),
    );
    this.render(document);
  }

  unfoldAll(document?: MindmapDocument): void {
    this.folded.clear();
    const doc = document ?? this.host.getDocument();
    if (doc) this.render(doc);
  }
}
