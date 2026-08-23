/**
 * Minimal structural mock of the public Obsidian API for integration tests.
 *
 * Only the surfaces the plugin actually uses are modeled. Behavior follows
 * the documented semantics of each API closely enough to exercise view
 * lifecycle, routing, and persistence (design spec §11.3): leaves own one
 * view, `TextFileView` loads file content into `setViewData`, saves write
 * through `Vault.modify`, and external modifications propagate back to open
 * views and the metadata cache.
 */

// ---------------------------------------------------------------------------
// Events base
// ---------------------------------------------------------------------------

export interface EventRef {
  name: string;
  fn: (...args: unknown[]) => void;
  ctx?: unknown;
}

export class Events {
  private listeners = new Map<string, Array<{ fn: (...args: unknown[]) => void; once?: boolean }>>();

  on(name: string, fn: (...args: unknown[]) => void, ctx?: unknown): EventRef {
    const list = this.listeners.get(name) ?? [];
    list.push({ fn });
    this.listeners.set(name, list);
    return { name, fn, ctx };
  }

  offref(ref: EventRef): void {
    const list = this.listeners.get(ref.name);
    if (!list) return;
    const index = list.findIndex((l) => l.fn === ref.fn);
    if (index >= 0) list.splice(index, 1);
  }

  trigger(name: string, ...args: unknown[]): void {
    for (const listener of [...(this.listeners.get(name) ?? [])]) {
      listener.fn(...args);
    }
  }
}

// ---------------------------------------------------------------------------
// Files and vault
// ---------------------------------------------------------------------------

export class TAbstractFile {
  vault!: Vault;
  path: string;
  name: string;
  parent: TFolder | null = null;

  constructor(path: string) {
    this.path = path;
    this.name = path.split("/").pop() ?? path;
  }
}

export class TFile extends TAbstractFile {
  extension: string;
  basename: string;
  stat = { ctime: 0, mtime: 0, size: 0 };

  constructor(path: string) {
    super(path);
    const dot = this.name.lastIndexOf(".");
    this.extension = dot >= 0 ? this.name.slice(dot + 1) : "";
    this.basename = dot >= 0 ? this.name.slice(0, dot) : this.name;
  }
}

export class TFolder extends TAbstractFile {
  isRoot(): boolean {
    return this.path === "/";
  }
}

export class Vault extends Events {
  private files = new Map<string, TFile>();
  private contents = new Map<string, string>();
  /** When set, the next modify() rejects (save-failure simulation). */
  failNextModify: Error | null = null;

  create(path: string, data: string): TFile {
    if (this.files.has(path)) throw new Error(`File already exists: ${path}`);
    const file = new TFile(path);
    file.vault = this;
    this.files.set(path, file);
    this.contents.set(path, data);
    this.trigger("create", file);
    return file;
  }

  modify(file: TFile, data: string): Promise<void> {
    if (this.failNextModify) {
      const error = this.failNextModify;
      this.failNextModify = null;
      return Promise.reject(error);
    }
    this.contents.set(file.path, data);
    this.trigger("modify", file);
    return Promise.resolve();
  }

  read(file: TFile): string {
    return this.contents.get(file.path) ?? "";
  }

  delete(file: TFile): Promise<void> {
    this.files.delete(file.path);
    this.contents.delete(file.path);
    this.trigger("delete", file);
    return Promise.resolve();
  }

  getAbstractFileByPath(path: string): TFile | TFolder | null {
    return this.files.get(path) ?? null;
  }

  getMarkdownFiles(): TFile[] {
    return Array.from(this.files.values()).filter((f) => f.path.endsWith(".md"));
  }

  /** Resource URL for embeds: deterministic fake scheme in tests. */
  getResourcePath(file: TFile): string {
    return `app://mock/${file.path}`;
  }
}

// ---------------------------------------------------------------------------
// Metadata cache
// ---------------------------------------------------------------------------

export interface CachedMetadata {
  frontmatter?: Record<string, string | number | string[]>;
  tags?: { tag: string; position: { start: { line: number } } }[];
}

/** Extracts frontmatter tags and inline #tags the way the real cache does. */
export function buildMockCache(data: string): CachedMetadata {
  const cache: CachedMetadata = {};
  const frontmatterMatch = data.match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (frontmatterMatch) {
    const yaml = frontmatterMatch[1];
    const tags: string[] = [];
    const flow = yaml.match(/^tags:\s*\[(.*)\]\s*$/m);
    const block = yaml.match(/^tags:\s*\n((?:\s*-\s*\S+\n?)+)/m);
    const scalar = yaml.match(/^tags:\s*(\S+)\s*$/m);
    if (flow) tags.push(...flow[1].split(",").map((t) => t.trim()).filter(Boolean));
    if (block) for (const m of block[1].matchAll(/-\s*(\S+)/g)) tags.push(m[1]);
    if (scalar && !scalar[1].includes("[")) tags.push(scalar[1]);
    if (tags.length) {
      cache.frontmatter = { tags: [...new Set(tags)] };
    }
  }
  const inline = [...data.matchAll(/(^|\s)#([A-Za-z0-9_/-]+)/g)]
    .filter((m) => !m[0].startsWith("---"))
    .map((m) => ({ tag: m[2], position: { start: { line: 0 } } }));
  if (inline.length) cache.tags = inline;
  return cache;
}

export function getAllTags(cache: CachedMetadata | null | undefined): string[] | null {
  if (!cache) return null;
  const tags: string[] = [];
  for (const tag of cache.tags ?? []) tags.push("#" + tag.tag);
  const frontmatter = cache.frontmatter;
  if (frontmatter) {
    const raw = frontmatter.tags ?? frontmatter.tag;
    if (typeof raw === "string") tags.push("#" + raw);
    else if (Array.isArray(raw)) for (const t of raw) tags.push("#" + t);
  }
  return [...new Set(tags)];
}

export class MetadataCache extends Events {
  private caches = new Map<string, CachedMetadata | null>();
  private pending = new Set<string>();

  constructor(private vault: Vault) {
    super();
    this.vault.on("create", (file: unknown) => {
      if (file instanceof TFile) this.refresh(file);
    });
    this.vault.on("modify", (file: unknown) => {
      if (file instanceof TFile) this.refresh(file);
    });
  }

  /** Marks a file's cache as not-yet-computed (delayed cache simulation). */
  markPending(path: string): void {
    this.pending.add(path);
    this.caches.set(path, null);
  }

  private refresh(file: TFile): void {
    if (this.pending.has(file.path)) return;
    const cache = buildMockCache(this.vault.read(file));
    this.caches.set(file.path, cache);
    this.trigger("changed", file, cache);
  }

  getFileCache(file: TFile): CachedMetadata | null {
    return this.caches.get(file.path) ?? null;
  }

  /** Resolves a pending file and emits the change event. */
  resolve(path: string): void {
    this.pending.delete(path);
    const file = this.vault.getAbstractFileByPath(path);
    if (file instanceof TFile) this.refresh(file);
  }

  resolvedLinks: Record<string, Record<string, number>> = {};

  /** Resolves a wikilink target by basename, like the real cache. */
  getFirstLinkpathDest(linkpath: string, _sourcePath: string): TFile | null {
    const target = linkpath.split("/").pop() ?? linkpath;
    for (const file of this.caches.keys()) {
      const base = file.split("/").pop() ?? file;
      if (base === target || base === `${target}.md`) {
        const found = this.vault.getAbstractFileByPath(file);
        if (found instanceof TFile) return found;
      }
    }
    return null;
  }
}

// ---------------------------------------------------------------------------
// Views and workspace
// ---------------------------------------------------------------------------

 

/** View-local keymap stand-in (Obsidian `Scope`). Tests dispatch DOM events. */
export class Scope {
  constructor(_parent?: Scope | null) {}
  register(
    _modifiers: string[] | null,
    _key: string | null,
    _func: (evt: KeyboardEvent) => unknown,
  ): { scope: Scope } {
    return { scope: this };
  }
  unregister(_handler: { scope: Scope }): void {}
}

export class View {
  app: App;
  leaf: WorkspaceLeaf;
  containerEl: HTMLElement;
  contentEl: HTMLElement;
  scope: Scope | null = null;

  constructor(leaf: WorkspaceLeaf) {
    this.leaf = leaf;
    this.app = leaf.app;
    this.containerEl = document.createElement("div");
    this.containerEl.className = "workspace-leaf-content";
    const header = document.createElement("div");
    header.className = "view-header";
    const headerRight = document.createElement("div");
    headerRight.className = "view-header-right";
    header.appendChild(headerRight);
    this.contentEl = document.createElement("div");
    this.contentEl.className = "view-content";
    this.containerEl.appendChild(header);
    this.containerEl.appendChild(this.contentEl);
  }

  load(): void {
    // Real Obsidian hosts view DOM inside the workspace document; the mock
    // attaches to the jsdom body so focus and hit-testing work.
    document.body.appendChild(this.containerEl);
    (this as any).onload?.();
  }

  unload(): void {
    (this as any).onUnload?.();
    this.containerEl.remove();
  }

  getViewType(): string {
    return "view";
  }
}

export class ItemView extends View {}

export class TextFileView extends ItemView {
  file: TFile | null = null;
  data = "";
  /** Set by requestSave, cleared by a successful save. */
  dirty = false;

  allowNoFile(_data: string): boolean {
    return false;
  }

  getViewData(): string {
    return this.data;
  }

  setViewData(_data: string, _clear: boolean): void {
    throw new Error("TextFileView subclass must implement setViewData");
  }

  load(): void {
    super.load();
    if (this.file) {
      const content = this.app.vault.read(this.file);
      this.setViewData(content, true);
    }
  }

  /** Real Obsidian loads the file through setState (state.file). */
  async setState(state: { file?: string }, _result?: unknown): Promise<void> {
    if (state?.file) {
      const file = this.app.vault.getAbstractFileByPath(state.file);
      if (file instanceof TFile) {
        this.file = file;
        this.setViewData(this.app.vault.read(file), true);
      }
    }
  }

  requestSave(): void {
    this.dirty = true;
    this.app.workspace.recordSaveRequest(this);
  }

  save(): Promise<void> {
    if (!this.file) return Promise.resolve();
    return this.app.vault.modify(this.file, this.getViewData()).then(() => {
      this.dirty = false;
    });
  }
}

export class MarkdownView extends TextFileView {
  getViewType(): string {
    return "markdown";
  }

  setViewData(data: string, _clear: boolean): void {
    this.data = data;
  }

  clear(): void {
    this.data = "";
  }
}

/** Mirrors Obsidian's ViewCreator: a factory receiving the leaf. */
export type ViewConstructor = (leaf: WorkspaceLeaf) => View;

export class WorkspaceLeaf {
  app: App;
  view: View | null = null;

  constructor(app: App) {
    this.app = app;
  }

  async openFile(file: TFile, openState?: { state?: Record<string, unknown> }): Promise<void> {
    const type = (openState?.state?.type as string) ?? "markdown";
    await this.setViewState({
      type,
      state: { ...(openState?.state ?? {}), file: file.path },
    });
    this.app.workspace.activeLeaf = this;
    this.app.workspace.trigger("file-open", file);
    // Real Obsidian publishes a final layout-change after file-open once
    // native Markdown navigation has settled.
    this.app.workspace.trigger("layout-change");
  }

  async setViewState(viewState: { type: string; state?: Record<string, unknown> }): Promise<void> {
    const registry = this.app.workspace.viewRegistry;
    const ctor = registry.get(viewState.type);
    if (!ctor) throw new Error(`No view registered for type ${viewState.type}`);
    if (this.view) {
      if (this.view instanceof TextFileView) this.app.untrackView(this.view);
      if (this.view instanceof TextFileView && this.view.dirty) {
        await this.view.save().catch(() => undefined);
      }
      this.view.unload();
    }
    const view = ctor(this);
    this.view = view;
    const filePath = viewState.state?.file as string | undefined;
    if (view instanceof TextFileView && filePath) {
      const file = this.app.vault.getAbstractFileByPath(filePath);
      if (file instanceof TFile) view.file = file;
    }
    view.load();
    if (view instanceof TextFileView) this.app.trackView(view);
    if (viewState.state && typeof (view as any).setState === "function") {
      await (view as any).setState(viewState.state);
    }
    this.app.workspace.trigger("layout-change");
  }

  getViewState(): { type: string; state: Record<string, unknown> } {
    const view = this.view;
    if (!view) return { type: "", state: {} };
    const state = typeof (view as any).getState === "function" ? (view as any).getState() : {};
    return { type: view.getViewType(), state };
  }
}

export class Workspace extends Events {
  app: App;
  viewRegistry = new Map<string, ViewConstructor>();
  activeLeaf: WorkspaceLeaf | null = null;
  leaves: WorkspaceLeaf[] = [];
  saveRequests: { view: TextFileView; at: number }[] = [];
  /** Records openLinkText calls for link-navigation assertions. */
  openLinkTextCalls: { linktext: string; sourcePath: string }[] = [];

  constructor(app: App) {
    super();
    this.app = app;
  }

  async openLinkText(linktext: string, sourcePath: string): Promise<void> {
    this.openLinkTextCalls.push({ linktext, sourcePath });
    const dest = this.app.metadataCache.getFirstLinkpathDest(linktext, sourcePath);
    if (dest && this.activeLeaf) {
      await this.activeLeaf.openFile(dest);
    }
  }

  getRightLeaf(_split: boolean): WorkspaceLeaf | null {
    return null;
  }

  getLeavesOfType(type: string): WorkspaceLeaf[] {
    return this.leaves.filter((leaf) => leaf.view?.getViewType() === type);
  }

  getActiveViewOfType<T extends View>(type: new (...args: never[]) => T): T | null {
    const view = this.activeLeaf?.view;
    if (view instanceof type) return view;
    return null;
  }

  setActiveLeaf(leaf: WorkspaceLeaf): void {
    this.activeLeaf = leaf;
    this.trigger("active-leaf-change");
  }

  /** Creates a leaf registered with this workspace. */
  /** Non-deprecated replacement for reading `activeLeaf` directly. */
  getLeaf(newLeaf?: boolean): WorkspaceLeaf {
    if (newLeaf) return this.newLeaf();
    return this.activeLeaf ?? this.newLeaf();
  }

  /** Most recently created leaf is sufficient for stale-active-leaf routing tests. */
  getMostRecentLeaf(): WorkspaceLeaf | null {
    return this.leaves.at(-1) ?? this.activeLeaf;
  }

  newLeaf(): WorkspaceLeaf {
    const leaf = new WorkspaceLeaf(this.app);
    this.leaves.push(leaf);
    this.activeLeaf = leaf;
    return leaf;
  }

  registerView(type: string, ctor: ViewConstructor): void {
    this.viewRegistry.set(type, ctor);
  }

  recordSaveRequest(view: TextFileView): void {
    this.saveRequests.push({ view, at: Date.now() });
  }
}

// ---------------------------------------------------------------------------
// App
// ---------------------------------------------------------------------------

export class App {
  vault: Vault;
  metadataCache: MetadataCache;
  workspace: Workspace;
  scope: Scope;
  private openFileViews = new Set<TextFileView>();

  constructor() {
    this.vault = new Vault();
    this.metadataCache = new MetadataCache(this.vault);
    this.workspace = new Workspace(this);
    this.scope = new Scope();
    // Native Markdown view is always available (Obsidian built-in).
    this.workspace.registerView("markdown", (leaf) => new MarkdownView(leaf));
    // External writes propagate to open text views (two-pane semantics).
    this.vault.on("modify", (file: unknown) => {
      if (!(file instanceof TFile)) return;
      const tFile = file;
      for (const view of this.openFileViews) {
        if (view.file?.path === tFile.path && !view.dirty) {
          view.setViewData(this.vault.read(tFile), false);
        }
      }
    });
  }

  trackView(view: TextFileView): void {
    this.openFileViews.add(view);
  }

  untrackView(view: TextFileView): void {
    this.openFileViews.delete(view);
  }
}

// ---------------------------------------------------------------------------
// Plugin surface
// ---------------------------------------------------------------------------

export interface Command {
  id: string;
  name: string;
  checkCallback?: (checking: boolean) => boolean | undefined;
  callback?: () => void;
  editorCallback?: () => void;
}

export class Plugin {
  app: App;
  manifest: { id: string; name: string; version: string; minAppVersion: string };
  commands: Command[] = [];
  settingTabs: unknown[] = [];
  eventRefs: EventRef[] = [];
  private storedData: Record<string, unknown> | null = null;

  constructor(
    app: App,
    manifest: { id: string; name: string; version: string; minAppVersion: string },
  ) {
    this.app = app;
    this.manifest = manifest;
  }

  addCommand(command: Command): Command {
    this.commands.push(command);
    return command;
  }

  registerView(type: string, ctor: ViewConstructor): void {
    this.app.workspace.registerView(type, ctor);
  }

  addSettingTab(tab: unknown): void {
    this.settingTabs.push(tab);
  }

  registerEvent(ref: EventRef): EventRef {
    this.eventRefs.push(ref);
    return ref;
  }

  register(cb: () => unknown): void {
    cb();
  }

  async loadData(): Promise<Record<string, unknown> | null> {
    return this.storedData;
  }

  async saveData(data: Record<string, unknown>): Promise<void> {
    this.storedData = data;
  }
}

export class PluginSettingTab {
  app: App;
  plugin: Plugin;
  containerEl: HTMLElement;

  constructor(app: App, plugin: Plugin) {
    this.app = app;
    this.plugin = plugin;
    this.containerEl = document.createElement("div");
  }

  display(): void {}
  hide(): void {}
}

// ---------------------------------------------------------------------------
// Settings, menus, notices
// ---------------------------------------------------------------------------

/**
 * Installs Obsidian's HTMLElement helpers (empty/addClass/removeClass/
 * createEl/toggleClass) onto the jsdom prototype so view code can use the
 * documented DOM convenience API under test.
 */
export function installDomHelpers(): void {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;

  proto.empty = function (this: HTMLElement) {
    while (this.firstChild) this.removeChild(this.firstChild);
  };

  proto.addClass = function (this: HTMLElement, ...classes: string[]) {
    for (const cls of classes) this.classList.add(cls);
    return this;
  };

  proto.hasClass = function (this: HTMLElement, cls: string): boolean {
    return this.classList.contains(cls);
  };

  proto.removeClass = function (this: HTMLElement, ...classes: string[]) {
    for (const cls of classes) this.classList.remove(cls);
    return this;
  };

  proto.toggleClass = function (this: HTMLElement, cls: string, value: boolean) {
    this.classList.toggle(cls, value);
    return this;
  };

  proto.createEl = function (
    this: HTMLElement,
    tag: string,
    options?: string | { cls?: string; text?: string; attr?: Record<string, string> },
  ): HTMLElement {
    const el = this.ownerDocument.createElement(tag);
    const opts = typeof options === "string" ? { cls: options } : (options ?? {});
    if (opts.cls) el.addClass(...opts.cls.split(/\s+/));
    if (opts.text !== undefined) el.textContent = opts.text;
    if (opts.attr) for (const [key, value] of Object.entries(opts.attr)) el.setAttribute(key, value);
    this.appendChild(el);
    return el;
  };

  // Obsidian's typed shorthand helpers (targets of the prefer-create-el rule).
  const createTyped = <K extends keyof HTMLElementTagNameMap>(
    tag: K,
  ): ((
    this: HTMLElement,
    options?: { cls?: string; text?: string; attr?: Record<string, string> },
  ) => HTMLElementTagNameMap[K]) =>
    function (
      this: HTMLElement,
      options?: { cls?: string; text?: string; attr?: Record<string, string> },
    ): HTMLElementTagNameMap[K] {
      return this.createEl(tag, options);
    };

  // Global SVG shorthand targeted by prefer-create-el (src uses it un-imported
  // against the real typings, which declare it globally).
  // window (not globalThis) keeps popout-window compatibility lint happy.
  const w = window as unknown as Record<string, unknown>;
  w.createSvg = (tag: string): SVGElement =>
    document.createElementNS("http://www.w3.org/2000/svg", tag);

  proto.createDiv = createTyped("div");
  proto.createSpan = createTyped("span");
  proto.createP = createTyped("p");
  proto.createUl = createTyped("ul");
  proto.createLi = createTyped("li");
  proto.createPre = createTyped("pre");
  proto.createButton = createTyped("button");
  proto.createHeader = createTyped("header");
  proto.createInput = createTyped("input");
}

installDomHelpers();

export class Setting {
  controlEl: HTMLElement;
  private toggle?: HTMLInputElement;
  private select?: HTMLSelectElement;
  private dropdownChange?: (value: string) => unknown;
  private toggleChange?: (value: boolean) => unknown;

  constructor(public containerEl: HTMLElement) {
    this.controlEl = document.createElement("div");
    containerEl.appendChild(this.controlEl);
  }

  setName(name: string): this {
    const el = document.createElement("div");
    el.textContent = name;
    this.containerEl.prepend(el);
    return this;
  }

  setDesc(desc: string): this {
    const el = document.createElement("div");
    el.textContent = desc;
    this.containerEl.appendChild(el);
    return this;
  }

  addToggle(cb: (component: { setValue: (v: boolean) => unknown; onChange: (cb: (v: boolean) => unknown) => unknown }) => unknown): this {
    const input = document.createElement("input");
    input.type = "checkbox";
    input.addEventListener("change", () => {
      this.toggleChange?.(input.checked);
    });
    this.controlEl.appendChild(input);
    this.toggle = input;
    cb({
      setValue: (v: boolean) => {
        input.checked = v;
      },
      onChange: (handler: (v: boolean) => unknown) => {
        this.toggleChange = handler;
      },
    });
    return this;
  }

  addDropdown(cb: (component: DropdownComponentShim) => unknown): this {
    const select = document.createElement("select");
    select.addEventListener("change", () => {
      this.dropdownChange?.(select.value);
    });
    this.controlEl.appendChild(select);
    this.select = select;
    cb({
      addOptions: (options: Record<string, string>) => {
        for (const [value, text] of Object.entries(options)) {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = text;
          select.appendChild(option);
        }
        return this;
      },
      setValue: (value: string) => {
        select.value = value;
      },
      onChange: (handler: (value: string) => unknown) => {
        this.dropdownChange = handler;
      },
    });
    return this;
  }

  /** Test helper: simulate a dropdown change. */
  __changeDropdown(value: string): void {
    if (!this.select) throw new Error("no dropdown on this setting");
    this.select.value = value;
    this.dropdownChange?.(value);
  }

  /** Test helper: simulate a toggle change. */
  __toggle(value: boolean): void {
    if (!this.toggle) throw new Error("no toggle on this setting");
    this.toggle.checked = value;
    this.toggleChange?.(value);
  }
}

export interface DropdownComponentShim {
  addOptions(options: Record<string, string>): unknown;
  setValue(value: string): void;
  onChange(handler: (value: string) => unknown): unknown;
}

export class Notice {
  static log: string[] = [];

  constructor(message: string) {
    Notice.log.push(message);
  }
}

export class Menu {
  items: { title: string; onClick: () => void }[] = [];

  addItem(cb: (item: MenuItem) => unknown): this {
    const item = new MenuItem();
    cb(item);
    this.items.push({ title: item.title, onClick: item.handler });
    return this;
  }

  __click(title: string): void {
    const item = this.items.find((i) => i.title === title);
    if (item) item.onClick();
  }
}

export class MenuItem {
  title = "";
  icon = "";
  handler: () => void = () => undefined;

  setTitle(title: string): this {
    this.title = title;
    return this;
  }

  setIcon(icon: string): this {
    this.icon = icon;
    return this;
  }

  setSection(_section: string): this {
    return this;
  }

  setDisabled(_disabled: boolean): this {
    return this;
  }

  onClick(cb: () => void): this {
    this.handler = cb;
    return this;
  }
}

/** Minimal AbstractInputSuggest stand-in: records queries for assertions. */
export abstract class AbstractInputSuggest<T> {
  static readonly queryLog: string[] = [];
  protected app: App;
  protected inputEl: HTMLInputElement;

  constructor(app: App, inputEl: HTMLInputElement) {
    this.app = app;
    this.inputEl = inputEl;
    // Real Obsidian attaches its own listener; the mock records queries.
    inputEl.addEventListener("input", () => {
      const value = inputEl.value;
      const open = value.lastIndexOf("[[");
      if (open < 0 || value.includes("]]", open)) return;
      AbstractInputSuggest.queryLog.push(value.slice(open + 2));
    });
  }

  abstract getSuggestions(query: string): T[];
  abstract renderSuggestion(value: T, el: HTMLElement): void;
  abstract selectSuggestion(value: T): void;

  close(): void {
    // No popover is rendered in the mock environment.
  }
}

export function normalizePath(path: string): string {
  return path.replace(/\\/g, "/").replace(/\/+/g, "/").replace(/^\//, "").replace(/\/$/, "");
}

/** Records icon names for assertions; renders a stable placeholder glyph. */
const iconLog: string[] = [];

export function setIcon(element: HTMLElement, iconId: string): void {
  iconLog.push(iconId);
  element.setAttribute("data-icon", iconId);
  element.addClass("nmm-icon");
}

export function getIconLog(): string[] {
  return iconLog;
}

export function resetIconLog(): void {
  iconLog.length = 0;
}

export { Menu as MenuAlias };
