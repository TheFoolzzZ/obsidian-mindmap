# Changelog

## Unreleased

- Fixed Outline Tab insertion under a tab-indented node. First-child
  transactions now preserve the parent's leading whitespace and marker
  spacing, so the new node remains valid CommonMark instead of triggering the
  fail-closed parse notice. Backspace also removes a newly inserted empty child
  together with its protective blank line, restoring the exact prior source.

Visual parity pass against a pixel-measured Whimsical reference (external
evaluation score 91/100, target ≥90):

- Connector knockout widened to the measured Whimsical gap: strands now
  stop 12 px before a label and resume 12 px after it
  (`EDGE_TEXT_GAP`), instead of hugging the text edges.
- Branch palette replaced with pixel-sampled Whimsical values (muted,
  not saturated primaries): magenta #ae3fca, blue #4886d3, teal
  #52ab9f, orange #da884a, yellow #efc54c, rose #c3505e, violet
  #691abc, indigo #6358ec, green #3c7669.
- Top-level branch rhythm is now enforced by a sweep pass (sibling
  roots 1.3 × pitch apart, no branch starts above one pitch below the
  previous branch's lowest node), fixing the "valley inversion" where
  a deep subtree could swing back above a neighbouring leaf branch.
- The branch fan is vertically centered on the root card by span
  midpoint, keeping the card on the visual middle of asymmetric trees.
- Canvas dot grid darkened to the sampled Whimsical tone (#d9dfe7).

- Connectors redrawn in the Whimsical style: one continuous SVG strand
  per parent-child pair runs at label mid-height with the 12 px knockout
  described above, so the text interrupts it cleanly. Per-node underline
  rules are gone (no more jagged segment look), the fold badge sits on
  the outgoing line, and the canvas layer no longer forces raster caching
  so edges stay crisp when zooming in.
- Mind map layout is now a right-growing tree in source order: branches
  never split into left/right groups, so inserting a node no longer
  relocates existing branches. Horizontal gaps are measured rule end to
  rule start (72 px from the root card edge, 80 px elsewhere).
- Note and file embeds render as openable chips and unresolved embeds as
  dashed missing chips; only real images render as thumbnails — no more
  broken-image icons for note embeds.
- Floating tool rail and zoom cluster switched to Whimsical-style
  icon-only controls with tooltips, accent-tinted active state, and a
  separator between the history and zoom groups.
- Brand/visual audit fixes: all ten branch colors now cycle (previously
  only six were used); light-mode muted text raised to WCAG AA (4.68:1);
  outline leaf dots now inherit their first-level branch color instead of
  always being blue. (An interim fix darkened teal/orange/yellow to 3:1;
  the sampled palette above later and deliberately relaxed that floor for
  decorative connector strokes — see the UI spec contrast clause.)

## 0.1.0

Initial release.

- Markdown-only data model: structural edits are applied as minimal
  source-range transactions with byte-preservation guarantees and fail-closed
  behavior on ambiguous documents.
- Tag-based routing (`mindmap` tag), file-menu override, and a source-session
  mechanism that hands a leaf back to the native editor when the tag is
  removed.
- Outline view: roving-focus tree with the full keyboard matrix, inline
  editing, drag-to-reorder/reparent with before/after/child zones,
  fold-all/unfold-all, `[[wikilink]]` and `![[image]]` rendering, and
  `[[`-triggered link suggestions.
- Mind map view: right-growing tree layout (d3-hierarchy tidy tree),
  SVG bezier connectors, pan/zoom with clamps and fit-to-view, spatial arrow
  navigation, drag with descendant-cycle rejection, fold badges, thumbnails
  with +N overflow, floating tool rail (Select/Pan/Add child/Add
  sibling/Fold) and zoom cluster (Undo/Redo/Fit/−/%/+).
- Cross-view parity: shared undo/redo history and instant reflection of
  edits between Outline and Mind map; per-view fold and camera state
  persisted through workspace view state.
- Diagnostics and read-only recovery states for missing/multiple roots,
  multiple trees or child lists, task lists, invalid indentation, and
  malformed front matter.
- Whimsical-inspired token system with light/dark themes, reduced-motion
  behavior, and Obsidian theme-variable fallbacks.
