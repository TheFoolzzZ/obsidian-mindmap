---
title: Native Mindmap product and implementation specification
date: 2026-08-16
status: approved-for-implementation
tags:
  - product/spec
  - obsidian/plugin
  - mindmap
aliases:
  - Native Mindmap Spec
---

# Native Mindmap product and implementation specification

> [!important] Authority
> This is the product, architecture, delivery, and acceptance source of truth for v1. If code, tickets, or secondary notes disagree with it, this document wins until the product owner approves a change.

## 1. Executive decision

The requested plugin is feasible using public Obsidian APIs. V1 will provide two editable presentations of one native Markdown document:

1. An outline view inspired by Mubu and Feishu Docs.
2. A right-growing mind-map view visually inspired by Whimsical.

The file remains readable and editable without the plugin. A `#mindmap` Obsidian tag opts a file into plugin rendering. The visual tree is derived from one H1 root plus one nested unordered list. Wiki links remain literal Markdown and therefore participate in Obsidian's native link graph and Backlinks. Direct image embeds are previewed in the outline and represented compactly in the map.

The design deliberately excludes free positioning and arbitrary cross-node edges. Those features require persistent geometry or graph metadata that cannot be reconstructed from a plain Markdown tree.

### 1.1 Working identity

| Item | Decision |
|---|---|
| Working product name | Native Mindmap |
| Plugin ID | `native-mindmap` |
| Trigger tag | `#mindmap` |
| Minimum Obsidian version | `1.7.2` initially; raise only when a required public API demands it |
| Desktop-only manifest flag | `false` |
| V1 editing target | Desktop |
| V1 mobile target | Open, browse, fold, pan/zoom, and follow links |
| Stable document target | Up to 500 nodes |

The working name is not a claim of affiliation with Whimsical. Product copy must describe the visual direction as "Whimsical-inspired", not as an official Whimsical product.

## 2. Goals and non-goals

### 2.1 Goals

- Store hierarchy and content in a normal `.md` file with no private sidecar content format.
- Automatically open a tagged file in the plugin view while leaving untagged Markdown untouched.
- Let the user switch among Outline, Mind map, and native Markdown source.
- Support structure editing from both visual views: rename, insert, delete, fold, reorder, reparent, undo, and redo.
- Preserve Obsidian wikilinks and Backlinks by writing standard `[[...]]` syntax.
- Preview direct image embeds in the outline and a compact representation in the mind map.
- Match the supplied Whimsical reference in composition, branch coloring, connector treatment, density, controls, and interaction rhythm. Visual parity is measurable, not vibes: an independent side-by-side evaluation of the same content must score ≥ 90/100, and pixel-level anchors (connector knockout gap, branch palette, line-vs-glyph placement, dot grid) are calibrated by sampling the reference rather than eyeballing. The measured contract lives in [[../specs/whimsical-ui-system]]; the rejected approaches live in [[../postmortems/2026-08-17-mindmap-visual-iteration]].
- Fail without data loss when the document is malformed, ambiguous, or externally changed.
- Meet Obsidian community-plugin API, lifecycle, security, styling, and packaging expectations.

### 2.2 Non-goals for v1

- Free-form node coordinates, manual connector routing, or arbitrary graph edges.
- Shapes, sticky notes, drawings, comments, multiplayer presence, or presentation mode.
- Full rendering or editing of `![[Other note]]`, heading transclusions, or block transclusions.
- Full mobile structure editing or touch drag-and-drop parity.
- Export to PNG, PDF, OPML, XMind, or Canvas.
- AI suggestions, telemetry, accounts, payments, or network requests.
- Rich WYSIWYG editing of multi-paragraph node bodies; body content is rendered in Outline but edited in Markdown source in v1.

## 3. Users and core journeys

### 3.1 Primary user

An Obsidian user who wants to brainstorm and organize a hierarchy visually without giving up portable Markdown, wiki links, local attachments, or the ability to edit the file with other tools.

### 3.2 Journey A: create and outline

1. Run `Native Mindmap: Create new mind map` from the command palette or folder menu.
2. The plugin creates a tagged Markdown template and opens it in Outline.
3. Rename the root, press Enter to add a sibling, Tab to add a child, and drag to reparent.
4. Type `[[` to select another note or add `![[image.png|320]]` to a node.
5. The source auto-saves as Markdown.

Success: closing the plugin and opening the file in a text editor shows a valid H1 plus nested list with the same hierarchy and content.

### 3.3 Journey B: switch to mind map and reorganize

1. Select Mind map in the view switcher.
2. The map fits the visible tree to the canvas.
3. Drag a node above/below a sibling to reorder it, or onto another node to reparent it.
4. Double-click/F2 to rename; Enter creates a sibling; Tab creates a child; Space folds a branch.
5. Undo and redo restore both hierarchy and Markdown text.

Success: switching back to Outline and Markdown source shows the same structure and order.

### 3.4 Journey C: follow knowledge links

1. A node contains `[[System Design|Architecture]]` and an image embed.
2. In Outline, the link is clickable and the image is visible.
3. In Mind map, the link is clickable and the first image appears as a compact thumbnail; additional images appear as a count badge.
4. Following the link uses normal Obsidian navigation and the source note retains a native backlink.

### 3.5 Journey D: recover from invalid source

1. A source edit introduces two H1 roots or ambiguous structural lists.
2. The plugin preserves the raw file and displays a diagnostic view.
3. The diagnostic identifies the first blocking line and offers `Open Markdown source`.
4. After the user repairs the source, the plugin reparses and restores the visual view.

Success: the plugin performs no structural write while validation is blocking.

## 4. Functional requirements

Priority meanings: `P0` is required for v1 release; `P1` may ship only after all P0 work is stable; `Later` is explicitly outside v1.

| ID | Priority | Requirement | Acceptance summary |
|---|---:|---|---|
| FR-001 | P0 | Recognize `#mindmap` through YAML `tags` or an inline tag. | Tagged Markdown routes to the plugin; untagged Markdown remains native. |
| FR-002 | P0 | Register a public `TextFileView` without claiming the `.md` extension. | Ordinary Markdown behavior and third-party Markdown extensions remain available. |
| FR-003 | P0 | Provide Outline, Mind map, and Markdown source switching. | Source switch cannot immediately route back in a loop. |
| FR-004 | P0 | Parse one H1 root and its nested unordered-list tree. | Valid files produce the tree defined in [[../specs/markdown-contract]]. |
| FR-005 | P0 | Edit root and node labels in Outline and Mind map. | The corresponding source span changes; unrelated bytes remain identical. |
| FR-006 | P0 | Add sibling/child, delete, indent/outdent, reorder, and reparent nodes. | Every operation produces valid Markdown and reparses to the intended tree. |
| FR-007 | P0 | Fold/unfold branches without changing file content. | Fold state is leaf-local view state. |
| FR-008 | P0 | Maintain transaction-based undo/redo. | Undo restores exact prior raw text and selection when possible. |
| FR-009 | P0 | Render and navigate `[[Note]]`, aliases, headings, and block links. | `openLinkText` receives the raw target and correct source path. |
| FR-010 | P0 | Offer note suggestions after typing `[[`. | Results search Vault Markdown files and insert native wiki syntax. |
| FR-011 | P0 | Preview direct image embeds in Outline. | Local image, width syntax, missing image, and renamed file cases are handled. |
| FR-012 | P0 | Show first image thumbnail or attachment badge in Mind map. | Images do not expand node geometry without bounds. |
| FR-013 | P0 | Auto-save through `TextFileView.data` and `requestSave`. | Closing or switching views flushes the current data. |
| FR-014 | P0 | Detect external changes and reparse. | An active inline edit is cancelled with a notice rather than silently overwriting external content. |
| FR-015 | P0 | Display actionable empty, loading, invalid, missing-embed, and save-error states. | Every state follows the UI specification and has a recovery action. |
| FR-016 | P0 | Create a new mind-map Markdown file from folder menu and command palette. | Naming collision creates the next available filename without overwriting. |
| FR-017 | P0 | Support keyboard-only traversal and editing. | All core operations are accessible without drag-and-drop. |
| FR-018 | P1 | Search/filter nodes in the current file. | Clearing search restores fold state and complete tree. |
| FR-019 | Later | Export PNG/PDF/OPML/XMind. | Not present in v1 code or UI. |
| FR-020 | Later | Full note transclusion and editing. | `![[Note]]` remains a compact unsupported-embed indicator in v1. |
| FR-021 | P0 | Reach Whimsical visual parity: layout rhythm, connector knockout, sampled palette, typography scale, and canvas texture per the UI specification. | An independent side-by-side evaluation against the same-content Whimsical render scores ≥ 90/100; pixel anchors (12 px label knockout, sampled branch colors, line at glyph geometric middle) match the UI spec within stated tolerances. Recorded result 2026-08-18: 91/100. |

## 5. Canonical file contract

The detailed grammar, validation rules, and source-edit algorithms are authoritative in [[../specs/markdown-contract]]. The canonical template is:

```markdown
---
tags:
  - mindmap
---

# Central topic

- First branch
  - Child with [[Related note]]
    ![[diagram.png|320]]
- Second branch
```

Content ownership is strict:

- Markdown owns root text, node labels, order, hierarchy, wiki links, and embeds.
- View state owns active mode, fold state, selection, pan, and zoom.
- Global plugin data owns only user preferences such as default mode and reduced-motion behavior.
- No essential tree content may be stored in `data.json`, workspace layout, DOM attributes, or generated IDs.

## 6. View routing and state

```mermaid
stateDiagram-v2
    [*] --> MarkdownView: open .md
    MarkdownView --> NativeMindmapView: cache contains #mindmap
    MarkdownView --> MarkdownView: no trigger tag
    NativeMindmapView --> Outline: first open / saved outline mode
    NativeMindmapView --> MindMap: saved map mode
    Outline --> MindMap: view switch
    MindMap --> Outline: view switch
    Outline --> MarkdownSource: source action
    MindMap --> MarkdownSource: source action
    MarkdownSource --> NativeMindmapView: return action or reopen
    NativeMindmapView --> MarkdownView: trigger tag removed
    NativeMindmapView --> Diagnostic: blocking parse error
    Diagnostic --> MarkdownSource: repair action
```

### 6.1 Router rules

- Register view type `native-mindmap-view` with `registerView`.
- Do not call `registerExtensions(['md'], ...)`.
- On `file-open`, act only on the active visible `MarkdownView` whose file matches the event file.
- Obtain tags from `MetadataCache.getFileCache` and `getAllTags`; wait for `metadataCache.changed` when cache is not ready.
- A `WeakMap<WorkspaceLeaf, string>` records an explicit source session as leaf → file path. While the same leaf shows the same file, `file-open`, layout, and metadata events must respect the bypass. Clear it when the leaf opens another file, closes, the plugin unloads, or the user runs Return to visual view.
- When restoring workspace state, the custom view state contains `{ file, mode, foldedNodeKeys, transform }`.
- Node keys in view state are best-effort source fingerprints, not content IDs. Failure to match after an external edit clears only the affected UI state.

### 6.2 Commands and menus

| Command ID | Obsidian `name` | Availability | Result |
|---|---|---|---|
| `create-mind-map` | `Create new mind map` | Always; also folder context menu | Create collision-safe canonical template and open Outline |
| `open-visual-view` | `Open current file as visual view` | Active tagged Markdown source | Clear source bypass and set the same leaf to `native-mindmap-view` |
| `switch-outline` | `Switch to outline` | Active plugin view | Change mode without changing content |
| `switch-mind-map` | `Switch to mind map` | Active plugin view | Change mode and fit on first entry |
| `open-markdown-source` | `Open Markdown source` | Active plugin view | Flush save, record source-session bypass, set same leaf to native Markdown |
| `undo` / `redo` | `Undo visual edit` / `Redo visual edit` | Active plugin view with history | Apply exact text transaction and restore best-effort selection |

Use `checkCallback`/`editorCheckCallback` so unavailable commands are hidden or disabled correctly. Command names omit the plugin name because Obsidian adds it in the command palette. Do not assign default hotkeys; users may configure them in Obsidian. The Markdown editor file menu exposes `Open as visual mind map` only when the current file has the trigger tag.

## 7. Architecture

### 7.1 Module boundaries

```text
src/
├── main.ts                  plugin lifecycle, registration, settings
├── routing/                 tag detection and leaf state transitions
├── view/                    TextFileView, toolbar, diagnostic shell
├── markdown/                parser, validator, source transactions
├── model/                   tree types, selection, history, commands
├── outline/                 outline renderer and keyboard behavior
├── mindmap/                 layout, SVG edges, DOM nodes, pan/zoom
├── obsidian/                links, suggestions, embeds, notices
├── settings/                user preferences
└── shared/                  constants, disposables, test helpers
```

Each module exposes a narrow interface:

- `parseMindmap(source): ParseResult` returns either a complete source-positioned document or blocking diagnostics.
- `applyTreeCommand(source, document, command): TransactionResult` returns new source, the reparsed document, selection mapping, and inverse transaction.
- `layoutMindmap(tree, measurements, options): LayoutResult` is pure and does not access DOM or Obsidian.
- `MindmapTextView` owns file data and delegates behavior; it does not contain parsing or layout algorithms.

### 7.2 Data flow

```mermaid
flowchart LR
    A[TextFileView.data] --> B[Markdown parser]
    B --> C{Valid?}
    C -->|No| D[Read-only diagnostic]
    C -->|Yes| E[Source-positioned tree]
    E --> F[Outline renderer]
    E --> G[Mind-map layout]
    G --> H[DOM nodes + SVG edges]
    F --> I[Tree command]
    H --> I
    I --> J[Source-range transaction]
    J --> K[Reparse + invariant check]
    K -->|Pass| A
    K -->|Fail| D
```

### 7.3 Runtime dependencies

| Dependency | Use | Constraint |
|---|---|---|
| `obsidian` | Public plugin APIs and types | Externalized from bundle |
| `mdast-util-from-markdown` | Position-aware CommonMark AST | Parse only; never stringify full source |
| `micromark-extension-frontmatter` | YAML frontmatter recognition | Preserve raw YAML bytes |
| `mdast-util-frontmatter` | Frontmatter AST node | Structure only |
| `d3-hierarchy` | Tidy-tree coordinates | Import package modules, not full D3 |
| `vitest` + `jsdom` | Unit/component tests | Development only |

Do not add Mind Elixir or Markmap: their internal models and rendering assumptions do not match editable image-aware DOM nodes plus lossless Markdown transactions.

### 7.4 Persistence and concurrency

- The view's `data` string is the in-memory source of truth while the custom view is active.
- Every accepted command updates `data`, reparses synchronously, updates history, rerenders, and invokes `requestSave()`.
- `getViewData()` returns `data`; `setViewData(newData, clear)` reparses external content and resets history only when `clear` indicates a new file.
- If `setViewData` arrives during an uncommitted inline edit, cancel that editor, discard only its unsaved field value, load external data, and show `File changed outside this view; the unfinished node edit was cancelled.`
- Flush with `await save()` before converting the leaf to native Markdown source.
- A save failure retains `data` and history in memory, displays a persistent error banner, and provides Retry and Open source actions.

## 8. Interaction specification

The visual implementation must follow [[../specs/whimsical-ui-system]].

### 8.1 Global chrome

- Keep the Obsidian view header at native breadcrumb height (breadcrumbs and native actions only).
- Outline / Mind map / Open Markdown source float on the canvas as one segmented row, pinned top-right on the same horizontal line as the left map rail.
- Bottom-right: Undo, Redo, and zoom controls (Fit on the map).
- All icon-only controls require tooltips and `aria-label`.

### 8.2 Outline keyboard model

Keyboard create/reparent matches Mind map. Indent/outdent commands stay in the transaction engine but are not bound to Tab; hierarchy changes use insert or drag `move`. Full delta: [[2026-08-18-outline-keyboard-drag-visual]].

| Input | Behavior |
|---|---|
| Click row | Select node |
| Double-click label or F2 | Edit raw node-label Markdown |
| Enter (not editing) | Root: insert child. Otherwise insert sibling after. Empty node opens the editor. |
| Tab (not editing) | Insert child, including on the root. Shift+Tab is a no-op. |
| Enter while editing | Commit the label; if not root, insert sibling after and edit it |
| Tab while editing | Commit the label, then insert child and edit it |
| Shift+Enter while editing | Insert a visual line break in the label. Stored as `<br>` on the same physical Markdown line. |
| Arrow Up/Down | Select previous/next visible node |
| Arrow Left | Fold expanded node; otherwise select parent |
| Arrow Right | Expand folded node; otherwise select first child |
| Backspace on empty new label | Remove the empty node and select previous visible node |
| Delete/Backspace outside editor | Open subtree-delete confirmation when descendants exist; delete leaf immediately |
| Space outside editor | Toggle fold |
| Mod+Z / Mod+Shift+Z | Undo / redo |

The root may be renamed and folded but never deleted or dragged. Dropping onto the root offers only the child zone. Drag hit-testing uses the label row (`.nmm-outline-row-main`), and a dedicated insertion line shows before/after/child.

### 8.3 Mind-map keyboard and pointer model

- Single-click selects; double-click or F2 edits. Clicking empty canvas or blurring the editor commits the label and does not insert a node (same as Outline). Enter while editing still adds a sibling; Tab while editing adds a child. Hovering a non-root label shows a 1 px frame in that node's branch color; the frame hides when the pointer leaves and stays visible while editing. The frame grows with the caret text up to the depth max width (root 280 / L1 260 / deeper 240), then wraps in place and keeps every line visible. Shift+Enter inserts a visual line break (`<br>` in source, still one physical line). As the box grows, the tree relayouts in place so neighboring nodes shift up or down and leave a gap; commit still writes the source.
- Enter adds sibling; Tab adds child; Delete follows the same subtree confirmation rule as Outline.
- Space folds; arrow keys navigate spatially using nearest node in that direction.
- Background drag pans. Mod+wheel or pinch zooms around the pointer; normal wheel pans.
- Dragging a node reveals three drop zones on valid targets: before, child, after.
- Dropping on self or a descendant is rejected with a short shake and tooltip.
- The map always auto-layouts after structure changes. The user cannot persist manual coordinates.

### 8.4 Links and embeds

- Display mode renders inline Markdown through `MarkdownRenderer.render` inside a lifecycle-managed child component.
- Edit mode exposes the raw source string, including brackets and aliases.
- Internal links use `workspace.openLinkText(target, sourcePath, paneType)`; modifier behavior follows Obsidian conventions.
- `[[` suggestions are implemented with `AbstractInputSuggest<TFile>` or an equivalent public API surface.
- Direct image embeds resolve with `getFirstLinkpathDest` and `vault.getResourcePath`.
- Outline honors `|width` and `|widthxheight`, capped by container width.
- Mind map displays the first image at at most 96 × 72 px; additional images use a `+N` badge.
- A missing image renders a compact broken-attachment state with filename and `Open source` action.
- A non-image `![[...]]` renders an attachment badge and remains preserved in source; it is not recursively embedded.

## 9. Error and empty states

| State | Detection | UI | Allowed actions |
|---|---|---|---|
| Untagged | Trigger tag absent | Native Markdown view | None from plugin |
| Empty tagged file | No H1/list but trigger exists | Empty state with valid template preview | Initialize, Open source |
| Blocking syntax | Parser/validator diagnostic | Read-only diagnostic with line number | Open source, Copy diagnostic |
| Missing link | Wiki target unresolved | Dotted underline and missing indicator | Create/open link through Obsidian behavior |
| Missing image | Target absent or non-file | Attachment placeholder | Open source |
| External change | `setViewData` differs | Refresh and notice | Continue with latest source |
| Save failure | `save` rejects | Persistent error banner | Retry, Open source |
| Large file | More than 500 nodes | Non-blocking performance warning | Continue, fold all, Open source |

Diagnostic messages name the source condition and recovery action. They do not expose stack traces to users.

## 10. Performance and accessibility

### 10.1 Performance budgets

Measured on a reference desktop recorded in the benchmark report:

- Parse plus first visual render for 500 text-only nodes: ≤ 1,000 ms at p95 across 10 warm runs.
- A rename/add/delete/move transaction at 500 nodes: ≤ 200 ms before debounced disk save.
- Pan/zoom updates use one animation frame and only mutate the transform container.
- Layout operates only on visible nodes; folded descendants have no DOM nodes or edges.
- Images use lazy loading and bounded thumbnails; collapsed/offscreen outline bodies do not decode full-size images.
- Event handlers use delegation at view/canvas level where practical.

### 10.2 Accessibility

- Outline is a semantic `tree` with `treeitem`, `aria-level`, `aria-expanded`, and roving tabindex.
- Mind-map nodes are keyboard-focusable and expose label, depth, child count, and folded state.
- Focus is always visible with a 2 px ring and 2 px offset.
- Color never carries state alone; selection, errors, and drop targets also use shape, border, icon, or text.
- Normal text contrast is at least 4.5:1; UI/focus indicators at least 3:1.
- Respect `prefers-reduced-motion`; disable node-transition interpolation and shake animation.

## 11. Testing specification

### 11.1 Parser fixtures

Cover at minimum:

- YAML tag and inline trigger tag.
- LF and CRLF line endings.
- Chinese, emoji, combining characters, aliases, heading links, and block links.
- `-`, `*`, and `+` markers with valid two- and four-space nesting.
- Fenced code containing fake headings/lists.
- Direct image embeds with width and width×height syntax.
- Node continuation paragraphs and one direct child list.
- Missing H1, two H1 roots, multiple structural top-level lists, multiple child lists, skipped indentation, and malformed frontmatter.

### 11.2 Transaction invariants

Every tree command test must assert:

1. The output reparses successfully.
2. The resulting tree equals the intended tree.
3. Source bytes outside declared edit ranges are identical.
4. The original line-ending convention is preserved.
5. Applying the inverse transaction restores the exact original source.
6. No command can create a cycle, delete the root, or move a node into its descendants.

Use property-based generation for valid trees up to depth 12 and at least 200 nodes. Random command sequences must preserve all invariants.

### 11.3 View and integration tests

- Tagged/untagged routing, delayed metadata cache, source bypass, tag removal, and workspace restoration.
- `TextFileView` get/set/save behavior, external change during editing, save failure, and unload cleanup.
- Outline keyboard matrix, drag positions, subtree confirmation, link suggestions, and image states.
- Map layout snapshots for right-only source-order growth, folds, long labels, images, and 500-node inputs.
- Light/dark CSS screenshots at 100%, 125%, and 150% zoom.
- Popout window smoke test ensuring DOM is created in the view-owned document.
- Mobile smoke test for opening, folding, panning/zooming, and link navigation.

### 11.4 Release gates

- `npm test`, typecheck, lint with `eslint-plugin-obsidianmd`, and production build all pass.
- No user-controlled `innerHTML`, global `app`, direct `workspace.activeLeaf`, unmanaged global listener, top-level Node/Electron import, or active-file `Vault.modify` usage.
- No CSS selector escapes `.native-mindmap` except documented theme/root token declarations scoped through the plugin view.
- Manual data-loss suite passes on a disposable Vault containing every parser fixture.
- Packaged GitHub release contains `main.js`, `manifest.json`, and `styles.css`; version, tag, and `versions.json` agree.
- Every P0 requirement has a passing automated or recorded manual acceptance result.

## 12. Implementation milestones

### Milestone 0: scaffold and executable contract

- Scaffold from the official sample plugin with TypeScript, esbuild, Vitest, jsdom, and Obsidian ESLint rules.
- Add the canonical template and all parser fixtures before implementing visual views.
- Implement shared types and pure parser/validator signatures.

Gate: fixtures compile; invalid examples fail with stable diagnostic codes; no plugin view exists yet.

### Milestone 1: Markdown engine

- Implement source-positioned parsing and validation.
- Implement rename, add, delete, indent/outdent, reorder, and reparent transactions test-first.
- Add exact undo/inverse transaction support and property-based tests.

Gate: every transaction invariant passes, including randomized command sequences. Do not start UI editing before this gate.

### Milestone 2: Obsidian view shell and routing

- Implement `MindmapTextView`, tag routing, source bypass, save lifecycle, settings, create-file command, and diagnostic shell.
- Render a read-only debug tree to prove file lifecycle and external updates.

Gate: routing and persistence integration tests pass in a disposable Vault; ordinary Markdown is unaffected.

### Milestone 3: editable Outline

- Implement semantic tree DOM, keyboard model, inline label editor, drag reorder/reparent, history, wikilinks, suggestions, and image preview.
- Apply Outline tokens and all component states.

Gate: all P0 Outline journeys pass by keyboard and pointer; byte-preservation suite remains green.

### Milestone 4: editable Mind map

- Implement measurement, right-growing tree layout, DOM nodes, SVG edges, pan/zoom, spatial navigation, drag zones, folds, thumbnails, and fit-to-view.
- Apply Whimsical-inspired tokens and reduced-motion behavior.

Gate: cross-view parity tests, layout snapshots, 500-node budgets, and visual QA pass. Visual QA means an independent side-by-side evaluation of the same content against the Whimsical reference scoring ≥ 90/100 (FR-021), with the score and screenshot recorded; pixel-level disputes are settled by measurement (row histograms, color sampling), not by eyeballing.

### Milestone 5: hardening and release

- Run light/dark, popout, mobile smoke, accessibility, plugin-guideline, and packaging checks.
- Produce README usage examples, known limitations, privacy statement (no network/telemetry), and release notes.

Gate: all P0 requirements and release gates pass with no open data-loss severity issue.

## 13. Risk review

These are the five points most likely to invalidate the implementation if handled casually:

1. **Whole-document serialization changes user content.** Mitigation: source ranges, inverse transactions, and byte-identity tests are release blockers.
2. **Automatic routing fights native Markdown source.** Mitigation: custom `TextFileView`, no `.md` extension registration, leaf-and-file source sessions, and routing integration tests.
3. **Two panes overwrite each other.** Mitigation: `setViewData` refresh, immediate in-memory commits, cancellation of unfinished field edits, and explicit save-error state. V1 does not promise concurrent merge.
4. **Images and 500 nodes degrade interaction.** Mitigation: visible-tree layout, bounded thumbnails, lazy loading, delegated events, and measured budgets.
5. **A Whimsical-looking prototype violates Obsidian guidelines.** Mitigation: scoped token CSS, public APIs, view-owned documents, lifecycle-managed components, keyboard parity, and official ESLint rules.

## 14. Definition of done

V1 is done when a user can create a tagged Markdown mind map, edit its hierarchy interchangeably in Outline and Mind map, follow native wiki links, preview direct images, switch safely to source, close and reopen without content drift, recover from malformed source without writes, and use a 500-node text map within the stated budgets. The same file must remain intelligible in an ordinary Markdown editor.

Anything outside that sentence is either a quality requirement described above or post-v1 scope; it is not a reason to expand the feature set during implementation.
