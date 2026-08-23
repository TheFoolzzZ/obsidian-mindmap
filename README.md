# Native Mindmap

An [Obsidian](https://obsidian.md) community plugin that turns a plain Markdown
outline into an editable Outline view and a Whimsical-inspired Mind map — with
**the Markdown file as the only source of truth**.

No databases, no sidecar files, no coordinates on disk. Every edit you make in
the visual views is applied to your note as a minimal, byte-preserving
Markdown edit.

## Quick start

1. Enable the plugin.
2. Add a `mindmap` tag to a note's front matter (or anywhere in the note):

   ```markdown
   ---
   tags:
     - mindmap
   ---

   # Central topic

   - First branch
     - Child with [[Related note]]
   - Second branch
   ```

3. Open the note. Files tagged `mindmap` open in the visual view
   automatically; for a tagged file you can also use the file menu →
   **Open as visual mind map**. Command palette: **Create new mind map**.

Chinese product snapshot and operator steps:
[业务说明](docs/product/business.md) · [操作手册](docs/product/user-guide.md).

## Two views over one document

- **Outline** — a keyboard-first tree with inline editing, drag to reorder or
  reparent, and `[[wikilink]]` / `![[embed]]` rendering.
- **Mind map** — a right-growing tree (source order, never left/right split)
  with pan/zoom, spatial arrow-key navigation, drag with before/after/child
  drop zones, fold badges, and image thumbnails.

The Obsidian header stays at normal breadcrumb height. Outline / Mind map /
Open source sit in one floating pill at the top-right of the canvas. Undo,
redo, and zoom sit at the bottom-right.

Both views share the same undo/redo history and stay in sync: edit in one,
switch to the other, and the change is already there. If the underlying
Markdown cannot be interpreted unambiguously, the view turns read-only and
offers to open the source editor instead of guessing.

### Keyboard reference

| Key | Outline | Mind map |
| --- | --- | --- |
| Arrows | Move between visible nodes | Move to nearest node in that direction |
| Enter | Insert sibling (child at root) | Insert sibling (child at root) |
| Tab | Insert child | Insert child |
| Shift+Tab | No-op (drag to reparent) | — |
| Space | Fold / unfold branch | Fold / unfold branch |
| F2 or double-click | Edit label inline | Edit label inline |
| Delete / Backspace | Delete node (confirms for subtrees) | Delete node (confirms for subtrees) |
| Mod+Z / Mod+Shift+Z | Undo / redo | Undo / redo |
| Mod + wheel | Zoom around the pointer | Zoom around the pointer; plain wheel pans |

## Known limitations (v1)

- Manual node positions are not persisted — layout is computed from the tree
  (by design; only pan/zoom/fold state is remembered per view).
- Task-list checkboxes and multiple child-list blocks under one parent are
  not routable to the visual views.
- Full note transclusion is not supported; images embed as thumbnails.
- Two panes showing the same file refresh each other but do not merge
  concurrent edits.

## Privacy

Native Mindmap collects nothing. It makes no network requests, includes no
telemetry or analytics, and stores all state (settings and per-view
pan/zoom/fold) locally in your vault and workspace. Everything the plugin
renders comes from your own Markdown files.

## Development

```bash
pnpm install
pnpm typecheck && pnpm lint && pnpm build && pnpm test
```

The test suite (Vitest + jsdom) covers the Markdown transaction engine,
routing, both renderers, and the 500-node performance budgets from the design
specification in `docs/plans/`.
