# Native Mindmap agent guide

This repository implements an Obsidian community plugin whose content source of truth is native Markdown.

Before changing product behavior, architecture, parsing, persistence, or acceptance criteria, read [the authoritative design specification](docs/plans/2026-08-16-obsidian-whimsical-mindmap-design.md). Implement the specification in its stated milestone order and stop at every acceptance gate.

When working on Markdown parsing or structural edits, also read [the Markdown contract](docs/specs/markdown-contract.md). Its byte-preservation and fail-closed rules are release blockers.

When working on layout, CSS, themes, map nodes, outline rows, toolbars, interaction states, or screenshots, also read [the Whimsical-inspired UI system](docs/specs/whimsical-ui-system.md). Use its tokens rather than inventing component-local colors or dimensions.

When changing the map layout or connector model, also read [the visual iteration postmortem](docs/postmortems/2026-08-17-mindmap-visual-iteration.md). It records rejected approaches (balanced left/right layout, center anchors, per-node underlines, image-only embeds) and the tests that guard against them; do not reintroduce them.

When changing user-facing product copy, chrome placement, keyboard semantics, or operator workflows, also update the Chinese [product snapshot](docs/product/business.md) and [operator guide](docs/product/user-guide.md). They are human-readable; they do not override the specification.

## Engineering constraints

- Use only public Obsidian APIs. The plugin view must extend `TextFileView`; do not overlay or replace internal Markdown editor DOM.
- Keep Markdown as the only content source of truth. View mode, zoom, pan, selection, and fold state may live in view state; node content and hierarchy may not.
- Apply structural changes as source-range transactions. Never stringify the entire parsed document after a node edit.
- Treat an invalid or ambiguous document as read-only. Preserve the source and offer a switch to the native Markdown editor.
- Scope all CSS beneath `.native-mindmap`; use the token layers from the UI specification and Obsidian theme variables.
- Use `this.app`, lifecycle registration helpers, `activeDocument`/view-owned documents, and browser-compatible dependencies. Keep `isDesktopOnly` false.
- Do not add network access, telemetry, AI features, free-form coordinates, arbitrary graph edges, or full note transclusion in v1.

## Completion rule

A milestone is complete only when its automated tests pass and its manual acceptance gate in the authoritative specification has been verified. The plugin is releasable only after every requirement marked `P0` and every release gate is satisfied.
