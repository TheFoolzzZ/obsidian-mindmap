---
title: Outline keyboard, drag, and visual delta
date: 2026-08-18
status: approved-for-implementation
tags:
  - product/spec
  - outline
aliases:
  - Outline interaction delta
---

# Outline keyboard, drag, and visual delta

> [!important] Authority
> This document amends [the product specification](2026-08-16-obsidian-whimsical-mindmap-design.md) §8.2 and [the UI system](../specs/whimsical-ui-system.md) §3, §5, and §7. Where they disagree, this document wins for Outline behavior and Outline chrome. It does not change Mind map layout, connectors, typography, or the tool rail.
>
> Markdown remains the only content source of truth. Structural edits stay source-range transactions. Fail-closed rules in [the Markdown contract](../specs/markdown-contract.md) are unchanged.

## 1. Goal

Make Outline the keyboard-first sibling of Mind map: **Enter** and **Tab** create nodes the same way the map does, drag-and-drop shows a clear insertion line, and Outline chrome uses the same Whimsical-inspired tokens at a denser type scale. Mind map appearance does not change. After an Outline edit, switching to Mind map shows the same tree because both views read the same Markdown.

## 2. Non-goals

- No Mind map layout, connector, palette, or tool-rail changes.
- Tab is never indent. Indent/outdent remain available only as `move` transactions driven by drag.
- No new fonts, palettes, network access, or row-level "Add child" text buttons.
- The map tool rail keeps Add child / Add sibling.

## 3. Keyboard model (amends §8.2)

Applies outside the inline editor unless noted. The root may be renamed and folded, never deleted or dragged.

| Input | Behavior |
|---|---|
| Click row | Select node |
| Double-click label or F2 | Edit raw node-label Markdown |
| Enter (not editing) | Root: `insertChild`. Any other node: `insertSibling` after. The new empty node opens the inline editor. |
| Tab (not editing) | `insertChild` on the selected node, including the root. Shift+Tab is a no-op (does not outdent; prevent default so focus does not leave the tree). |
| Enter while editing | Commit the label. If the node is not the root, then `insertSibling` after and edit the new node. |
| Shift+Enter while editing | Insert a visual line break (`<br>` on the same physical Markdown line). Does not create a node. |
| Tab while editing | Commit the label, then `insertChild` and edit the new node. |
| Escape while editing | Cancel; source unchanged. |
| Arrow Up/Down | Previous/next visible node |
| Arrow Left | Fold expanded node; otherwise select parent |
| Arrow Right | Expand folded node; otherwise select first child |
| Space outside editor | Toggle fold |
| Backspace on empty new label | Remove the empty node and select the previous visible node |
| Delete/Backspace outside editor | Confirm before deleting a subtree; delete a leaf immediately |
| Mod+Z / Mod+Shift+Z | Undo / redo |

The `indent` and `outdent` commands remain in the transaction engine. Outline no longer binds keys to them. Hierarchy changes from the keyboard happen only by inserting at the intended depth or by drag `move`.

## 4. Drag and insertion line

Hit-testing and the insertion indicator bind to `.nmm-outline-row-main` (the label row), never the nested `.nmm-outline-row` box that includes descendants.

Zones, measured on the label row height:

| Pointer position | Zone | Indicator |
|---|---|---|
| Top quarter | `before` | 2 px rounded horizontal line flush with the **top** of the label row, spanning the row content width |
| Bottom quarter | `after` | Same line flush with the **bottom** of the label row |
| Middle half | `child` | Same line at the **bottom**, indented one outline step (`--nmm-outline-indent`) to the child-label origin, plus a 12% accent tint on the label row |

Rules:

- Only nodes with `depth > 0` are draggable. Drag starts from the grip handle; a 4 px pointer movement threshold avoids turning a click into a drag.
- The root is never a `before` target. Hovering the root label row offers only `child` (reparent as last child of the root).
- Dropping on self or a descendant is rejected: no insertion line, existing cycle rejection (`CYCLE_OPERATION`) unchanged.
- On drop, apply `{ type: "move", nodeKey, targetKey, zone }` and reparse. The Mind map view, when next shown, layouts the same document with its existing right-growing algorithm.

The insertion line is a dedicated absolutely positioned element (`.nmm-outline-drop-line`), not an inset `box-shadow`. Color is `--nmm-focus`. Reduced motion: the line appears and disappears with no interpolation.

## 5. Outline visual system (amends UI spec §3 and §5)

Reuse existing `.native-mindmap` tokens. Do not introduce a second palette.

### 5.1 Type scale

Same family as Mind map (`--nmm-font-content`, user Obsidian font). Same weight hierarchy (root and first-level 500, deeper 400). **Smaller than the map and smaller than the previous Outline H1.**

| Role | Size | Line height | Weight |
|---|---:|---:|---:|
| Outline root | 18 px | 24 px | 500 |
| Outline depth 1 | 15 px | 22 px | 500 |
| Outline depth 2+ | 13 px | 20 px | 400 |
| Outline body / appendix | 12 px | 18 px | 400 |

Variant B (optional density, prototype only; production ships A unless product owner picks B): root 16/22/500, depth 1 13/20/500, depth 2+ 13/18/400.

### 5.2 Density and color

- `--nmm-outline-row-min-height`: 28 px (was 32).
- `--nmm-outline-indent`: 20 px (was 24).
- Leaf dots and group guides inherit `--nmm-branch-active` from the first-level branch (already assigned). Guides brighten on ancestor hover.
- Selected row: 3 px left accent plus 6% `--nmm-focus` tint. Color is never the only selected cue.
- Hover: 4% primary tint. No persistent row actions.
- Grip handle remains hover/focus only, 16 px, `--nmm-text-muted`.
- Embeds: image thumbnail as today; note/file as an openable Lucide chip (`file-text`); unresolved as a dashed missing chip (`file-x` + target). No emoji icons.

### 5.3 Row anatomy

```text
┌ grip ┬ fold/dot ┬ label / inline editor ┬ body wraps below ┐
│ 16px │   20px   │ flexible             │ hover grip only  │
```

No Add child / More cluster on the row. Destructive delete stays on keyboard confirmation.

## 6. Cross-view contract

```text
Outline Enter/Tab/drag → applyTreeCommand → Markdown
                                      ↘ Outline rerender
                                      ↘ Mind map, when visible, layouts the same tree
```

Mind map keyboard, pan/zoom, connectors, and floating chrome are out of scope. No new map tests are required beyond existing cross-view parity.

## 7. Acceptance

- Enter on a branch inserts a sibling and opens the editor; Tab inserts a child and opens the editor; Shift+Tab leaves source bytes unchanged.
- Tab while editing commits, then inserts a child.
- Dragging Gamma onto the bottom quarter of Alpha's **label row** shows `.nmm-outline-drop-line` at that row's bottom and drops as the next sibling. Dragging onto the middle of Alpha's label row shows an indented line and reparents as last child.
- `getBoundingClientRect` used for zones is the label row, so a parent with children still has a short hit box.
- Outline root type is 18/24/500. No `Add child` text in the Outline DOM.
- `pnpm test` including the updated M3 keyboard/drag cases is green. Byte-preservation suite remains green.
- Mind map visual CSS contract and layout snapshots are unchanged.
