---
title: Native Mindmap Whimsical-inspired UI system
date: 2026-08-16
status: normative
tags:
  - product/spec
  - ui/design-system
  - whimsical-inspired
---

# Native Mindmap Whimsical-inspired UI system

> [!important] Visual target
> Reproduce the supplied reference's visual language: pale dotted canvas, restrained chrome, white root card, colored first-level branches, smooth connectors, borderless deep nodes, compact typography, left-floating map tools, and bottom-right zoom controls. Preserve that identity in light mode and translate it into an Obsidian-compatible dark mode.

## 1. Design principles

1. **Canvas first.** Chrome recedes; the hierarchy owns the screen.
2. **Color explains ancestry.** Every first-level branch owns one color inherited by its visible descendants and connectors.
3. **Weight decreases with depth.** Root is a card, first-level nodes are emphasized labels, deeper nodes become text on a branch line.
4. **Quiet precision.** Small controls, short motion, soft shadows, no decorative gradients, glass effects, or oversized cards.
5. **Obsidian-native behavior.** Typography, focus, menus, tooltips, links, and dark mode respect host variables and conventions.

## 2. Token architecture

All CSS is scoped under `.native-mindmap`. Components consume component tokens, component tokens reference semantic tokens, and semantic tokens reference primitives or Obsidian variables.

### 2.1 Primitive tokens

```css
.native-mindmap {
  /* Neutral palette */
  --nmm-white: #ffffff;
  --nmm-slate-25: #fbfcfe;
  --nmm-slate-50: #f7f9fc;
  --nmm-slate-100: #eef2f7;
  --nmm-slate-200: #dde3ec;
  --nmm-slate-300: #c7d0dd;
  --nmm-slate-400: #8f9bab;
  --nmm-slate-500: #687587;
  --nmm-slate-600: #4a5665;
  --nmm-slate-700: #343e4a;
  --nmm-slate-800: #232b35;
  --nmm-slate-900: #171d24;
  --nmm-slate-950: #0f141a;

  /* Branch palette, assigned by first-level source order.
     Values pixel-sampled from Whimsical connectors (2026-08-18);
     they are more muted than saturated primaries. */
  --nmm-branch-magenta: #ae3fca;
  --nmm-branch-blue: #4886d3;
  --nmm-branch-teal: #52ab9f;
  --nmm-branch-orange: #da884a;
  --nmm-branch-yellow: #efc54c;
  --nmm-branch-rose: #c3505e;
  --nmm-branch-violet: #691abc;
  --nmm-branch-indigo: #6358ec;
  --nmm-branch-green: #3c7669;
  --nmm-branch-cyan: #4793a3; /* interpolated to the muted family */

  /* Interaction */
  --nmm-blue-500: #3b82f6;
  --nmm-blue-600: #2563eb;
  --nmm-red-500: #e5484d;
  --nmm-amber-500: #d99614;
  --nmm-green-500: #2b9a66;

  /* Geometry */
  --nmm-space-1: 4px;
  --nmm-space-2: 8px;
  --nmm-space-3: 12px;
  --nmm-space-4: 16px;
  --nmm-space-5: 20px;
  --nmm-space-6: 24px;
  --nmm-space-8: 32px;
  --nmm-radius-sm: 4px;
  --nmm-radius-md: 6px;
  --nmm-radius-lg: 8px;
  --nmm-radius-xl: 12px;
  --nmm-radius-pill: 999px;
  --nmm-shadow-root: 0 1px 2px rgb(15 23 42 / 0.08), 0 5px 14px rgb(15 23 42 / 0.07);
  --nmm-shadow-control: 0 2px 8px rgb(15 23 42 / 0.12);
  --nmm-duration-fast: 120ms;
  --nmm-duration-normal: 180ms;
  --nmm-ease-out: cubic-bezier(0.2, 0.8, 0.2, 1);
}
```

Branch assignment cycles only after all ten colors are used. Color is deterministic by first-level source order so opening the file produces stable colors without stored metadata.

### 2.2 Semantic tokens

```css
.native-mindmap {
  --nmm-canvas-bg: var(--nmm-slate-50);
  --nmm-canvas-dot: #d9dfe7;
  --nmm-surface: var(--nmm-white);
  --nmm-surface-raised: var(--nmm-white);
  --nmm-surface-hover: var(--nmm-slate-100);
  --nmm-text-primary: var(--nmm-slate-800);
  --nmm-text-secondary: var(--nmm-slate-600);
  --nmm-text-muted: var(--nmm-slate-500);
  --nmm-border-subtle: var(--nmm-slate-200);
  --nmm-border-strong: var(--nmm-slate-300);
  --nmm-focus: var(--interactive-accent, var(--nmm-blue-500));
  --nmm-link: var(--link-color, var(--nmm-blue-600));
  --nmm-danger: var(--text-error, var(--nmm-red-500));
  --nmm-warning: var(--text-warning, var(--nmm-amber-500));
  --nmm-success: var(--text-success, var(--nmm-green-500));
  --nmm-font-ui: var(--font-interface, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
  --nmm-font-content: var(--font-text, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif);
}

.theme-dark .native-mindmap {
  --nmm-canvas-bg: var(--nmm-slate-950);
  --nmm-canvas-dot: #2b3541;
  --nmm-surface: var(--nmm-slate-900);
  --nmm-surface-raised: #1c242d;
  --nmm-surface-hover: var(--nmm-slate-800);
  --nmm-text-primary: #e8edf3;
  --nmm-text-secondary: #b6c0cc;
  --nmm-text-muted: #7f8b99;
  --nmm-border-subtle: #2d3743;
  --nmm-border-strong: #45515f;
  --nmm-shadow-root: 0 1px 2px rgb(0 0 0 / 0.35), 0 7px 20px rgb(0 0 0 / 0.28);
  --nmm-shadow-control: 0 3px 12px rgb(0 0 0 / 0.35);
}
```

Branch connector strokes are decorative and intentionally reproduce the pixel-sampled Whimsical palette, even where that falls below 3:1 against the canvas (measured 2026-08-18: light teal 2.59:1, orange 2.62:1, yellow 1.56:1; dark violet 2.00:1). Matching the reference outranks the decorative contrast floor; Whimsical itself ships these values on a light canvas. The 3:1 minimum still applies to interactive accents — focus rings, selection outlines, hover states — and to any branch color used as text; branch colors must never carry body text (4.5:1). Dark mode keeps the sampled hues unchanged. Do not replace branch colors with the active Obsidian accent.

### 2.3 Component tokens

```css
.native-mindmap {
  --nmm-toolbar-height: 40px;
  --nmm-toolbar-bg: color-mix(in srgb, var(--nmm-surface) 96%, transparent);
  --nmm-toolbar-border: var(--nmm-border-subtle);
  --nmm-control-size: 32px;
  --nmm-control-radius: var(--nmm-radius-md);
  --nmm-control-hover: var(--nmm-surface-hover);
  --nmm-control-active: color-mix(in srgb, var(--nmm-focus) 12%, var(--nmm-surface));

  --nmm-root-bg: var(--nmm-surface-raised);
  --nmm-root-fg: var(--nmm-text-primary);
  --nmm-root-border: var(--nmm-border-subtle);
  --nmm-root-radius: var(--nmm-radius-md);
  --nmm-root-padding-y: 12px;
  --nmm-root-padding-x: 18px;

  --nmm-node-fg: var(--nmm-text-primary);
  --nmm-node-hover-bg: color-mix(in srgb, var(--nmm-focus) 7%, transparent);
  --nmm-node-selected-ring: var(--nmm-focus);
  --nmm-node-editor-bg: var(--nmm-surface-raised);

  --nmm-outline-row-min-height: 28px;
  --nmm-outline-indent: 20px;
  --nmm-outline-guide: var(--nmm-border-subtle);
  --nmm-outline-max-width: 960px;
  --nmm-image-max-width: 560px;
}
```

## 3. Typography

| Role | Family | Size | Weight | Line height | Notes |
|---|---|---:|---:|---:|---|
| Root map node | Content | 24 px | 500 | 30 px | One line by default, max width 280 px |
| First-level map node | Content | 18 px | 500 | 24 px | Bold enough to read at fit-to-view zoom |
| Deep map node | Content | 16 px | 400 | 22 px | Wrap as needed at 240 px; layout clears neighbors |
| Outline root | Content | 18 px | 500 | 24 px | Same weight as map L1, smaller than the map root |
| Outline depth 1 | Content | 15 px | 500 | 22 px | First-level branch labels |
| Outline depth 2+ | Content | 13 px | 400 | 20 px | Dense list; not below 12 px |
| Toolbar label | UI | 12 px | 500 | 16 px | Sentence case |
| Tooltip/menu | UI | 12 px | 400 | 16 px | Use Obsidian menu where available |
| Diagnostic title | UI | 16 px | 600 | 22 px | Error state only |

Avoid all-caps labels. Use sentence case. Preserve user-selected Obsidian font settings; do not download or bundle a web font.

## 4. Mind-map canvas

### 4.1 Background

- Fill the complete content region below the toolbar.
- Use a 1 px radial dot every 14 px in both directions; dots must stay softly visible against the canvas without reading as hard specks (light: `#d9dfe7`, pixel-sampled from Whimsical ~#d8dee4).
- Light: `--nmm-canvas-bg` with `--nmm-canvas-dot` at 70% opacity.
- Dark: dot opacity 60%; no glow or vignette.
- Canvas origin and dot grid move with pan only if the implementation can do so without repaint cost; otherwise dots remain viewport-fixed. Node geometry is authoritative, not dot alignment.

### 4.2 Layout

- Root is centered at world coordinate `(0, 0)`.
- Every branch grows to the right of the root in source order. Branches are never split into left/right groups, so inserting a node never relocates an existing branch. (A future option may add alternative growth directions; the right-only tree is the default.)
- Root-to-first-level horizontal gap: 72 px from card edge to label edge.
- Subsequent horizontal gap: 80 px measured text edge → text edge (parent's right text edge to the child's left text edge, both at label mid-height), so wide labels can never overlap.
- Compact row pitch is a one-line non-root box (floor 32 px) + 14 px, so the root card never inflates the tree's vertical rhythm. Target row-to-font ratio ≈ 2.8:1 (Whimsical density). A wrapping label uses its real line count; only adjacent nodes shift, by that extra height plus 14 px, so the rest of the map keeps the compact rhythm.
- Depth-1 sibling roots breathe 1.3 × compact pitch; every other pair uses each node's own half-height plus 14 px.
- A top-level sweep pass then re-derives depth-1 positions directly: sibling roots sit 1.3 × compact pitch apart, and the next subtree's top edge may not overlap the previous subtree's bottom edge (14 px gap). This guards against the d3 contour "valley inversion" where a short leaf branch lets the next subtree's deep children swing back above it (see the 2026-08-17 postmortem).
- The whole fan is vertically centered on the root card by span (midpoint of topmost and bottommost node centers), not by the first/last branch roots, so asymmetric subtrees do not push the card off the visual middle.
- Visible descendants only participate in layout.
- Fit-to-view leaves 48 px viewport padding and clamps scale to `0.25–1.6`.
- Manual zoom clamps to `0.2–2.5`.

### 4.3 Node treatment

| Depth | Treatment | Padding | Border/rule | Max width |
|---:|---|---|---|---:|
| Root | White/raised rounded card with soft shadow | 12 × 20 px | 1 px neutral | 280 px |
| 1 | Transparent label, medium weight | 4 × 2 px | None; the connector supplies the line | 260 px |
| 2+ | Transparent label, regular weight | 3 × 2 px | None; the connector supplies the line | 240 px |

- Connector anchors sit at label mid-height (pixel-verified against Whimsical: the line passes through the geometric middle of the glyph box, within ±1 px at reference scale). The line stops 12 px (`EDGE_TEXT_GAP`) before the child's left text edge and resumes 12 px after the parent's right text edge — Whimsical measures ~12-15 px from glyph edge to line end — so the label interrupts the line and the text stays fully legible (the Whimsical knockout look). Nodes carry no underline of their own — the connector strand is the only line.
- Root anchors spread along the right card edge in source order (topmost branch leaves nearest the top corner, bottommost nearest the bottom corner, inset 4 px), so adjacent curves fan out smoothly and never braid into one midpoint.
- Image thumbnail sits below label with 6 px gap, 6 px radius, and maximum 96 × 72 px. Embeds that resolve to notes or other non-image files render as a compact openable chip (icon + target name), never as a broken image; unresolvable embeds render as a dashed missing chip showing the raw target.
- Fold badge is a 16 px circle centered on the outgoing connector just beyond the right text edge. It contains plus/minus and child count in its accessible name. It is hidden unless the node is hovered/focused or the branch is folded — always-on badges read as noise dots on the connectors.

### 4.4 Connectors

- Use SVG paths behind DOM nodes.
- Stroke inherits the first-level branch color for the full branch.
- Root→L1 segment: 4 px; all deeper segments: 3.5 px. (Edge `data-depth` is the child depth, so the root segment selector is `[data-depth="1"]`.) Whimsical renders a uniform stroke within a branch; the root segment is only slightly bolder.
- No arrows.
- Cubic curve from 12 px past the source's right text edge at mid-height (root: spread along the right card edge, see §4.3) to 12 px before the target's left text edge at mid-height: horizontal tangent length is `clamp(distance × 0.45, 28 px, 84 px)`. A non-root parent with several children fans out from one point into smooth per-child curves. When parent and child share the same mid-height, the segment must be perfectly horizontal (no sag).
- Default opacity 0.96 light / 0.88 dark.
- Selected path may increase opacity/width by 0.5 px; unselected branches do not dim below 0.55.

## 5. Outline view

### 5.1 Layout

- Background uses `var(--background-primary)` rather than the dotted canvas.
- Center content at maximum width 960 px with 32 px horizontal and 36 px top padding on desktop.
- Root label has 12 px bottom margin.
- Row minimum height is 28 px; multiline rendered content grows naturally.
- Indentation is 20 px per level, capped only by horizontal scrolling rather than truncating hierarchy.
- A 1 px vertical guide runs through expanded child groups and brightens (branch-tinted) on ancestor hover.

### 5.2 Row anatomy

```text
┌ grip ┬ fold/bullet ┬ label / inline editor ┬ body / embeds wrap below ┐
│ 16px │    20px     │ flexible              │ hover grip only          │
```

- Drag handle is hidden until row hover/focus. Only the handle is `draggable`, so a label click selects rather than starts a drag.
- Hit-testing for drop zones uses `.nmm-outline-row-main`, never the nested subtree box.
- A parent uses a chevron button; a leaf uses a 6 px branch-colored dot.
- The selected row uses a 3 px left accent plus a 6% focus-tinted background. Color is accompanied by the accent shape.
- There is no row-level Add child control. Enter/Tab create nodes; destructive delete is keyboard confirmation.
- Dropping shows a 2 px `--nmm-focus` insertion line at the top (before) or bottom (after) of the label row. The child zone indents that line one step and tints the row.
- Inline editor has no permanent box. The label column takes the remaining space after grip and fold so wrapped text never crosses the group guide. The editor frame hugs the current text inside that column and grows wider then taller as the caret wraps or Shift+Enter inserts a line. Fold/dot markers sit vertically centered with the label block. On focus the editor uses a 1 px text-colored border.

### 5.3 Body and image presentation

- Body content begins below the label aligned with label text, with 6 px top gap.
- Text body uses 12 px / 18 px and `--nmm-text-secondary`.
- Direct image embeds have 8 px radius, 1 px subtle border, neutral checkerless background, and maximum width 560 px or container width.
- Honor the embedded width; never upscale past intrinsic dimensions.
- Multiple images stack with 8 px gap.

## 6. Controls

### 6.1 View header and floating mode chrome

- Keep the host Obsidian view header at native height: navigation arrows, folder breadcrumbs, and the leaf more-menu. Do not inject plugin controls into `.view-header`.
- Outline / Mind map / Open Markdown source are one floating segmented pill (`.nmm-float-mode`) on the canvas: text buttons for Outline and Mind map, file icon for source. Pin it to the top-right (`top: 16px; right: 16px`) so it stays on the same horizontal line as the left map rail and does not move when switching Outline and Mind map.
- Filename / path remain the Obsidian breadcrumb and tab title.
- No sticky plugin toolbar inside the canvas.

### 6.2 Floating map tool rail

- Position 16 px from left and 16 px from the top of the canvas.
- Width 40 px; each control 32 px; internal gap 4 px; container padding 4 px.
- Surface, 1 px border, 8 px radius, control shadow.
- V1 tools: Select, Pan, Add child, Add sibling, Fold branch. Controls are icon-only (16 px lucide glyphs) with a native tooltip plus accessible name; text labels are never used in the rail.
- The active mode tool (Select/Pan) shows an accent-tinted background and accent-colored icon.
- Select and Pan are mutually exclusive modes; keyboard shortcuts temporarily override Pan with Space hold.

### 6.3 Zoom cluster

- Position 16 px from right and bottom.
- Controls: Undo, Redo in one group; Fit, Zoom out, percentage, Zoom in in another.
- Height 32 px, 1 px separators, 6 px radius.
- Percentage is 44 px wide, tabular numerals, read-only button that resets to 100% when activated.

## 7. Interaction states

State priority: disabled → loading → dragging → editing → selected/focus → hover → default.

| Component | Hover | Selected/focus | Editing | Dragging | Disabled/error |
|---|---|---|---|---|---|
| Map node | 7% tint; branch-colored 1 px frame around the label | 2 px ring, 2 px offset | Same branch-colored frame; box grows with text then wraps at the depth max width, showing every line; neighbors shift to keep a gap | 65% opacity at source; ghost at pointer | Error icon + danger ring |
| Outline row | Neutral/tinted background | Left accent + tinted background | Text-colored 1 px frame hugging the label; box grows with text then wraps | Insertion line or child target fill | Muted text / error helper |
| Connector | +0.5 px width | Ancestor path emphasized | Unchanged | Valid target path emphasized | Invalid target uses danger dash |
| Control | Surface hover | Accent-tinted active | N/A | N/A | 45% opacity, no pointer action |
| Drop zone | Hidden | N/A | N/A | 2 px insertion line (before/after) or indented line + child tint | No line on self/descendant |

Transitions:

- Color/opacity: 120 ms ease-in-out.
- Node position after layout: 180 ms `--nmm-ease-out`.
- Fold expansion: 180 ms opacity + position; no height accordion on map.
- Drag ghost follows pointer without transition.
- Reduced motion: positions update immediately; shake becomes static danger outline.

## 8. Empty, loading, and diagnostic visuals

### Empty

- Center a 360 px maximum-width block.
- Use a small 56 px line icon, 16 px title, 13 px explanation.
- Primary action `Initialize mind map`; secondary text action `Open Markdown source`.
- Include a five-line Markdown preview so the user knows what will be written.

### Loading

- Under 200 ms: render nothing special to avoid flicker.
- Over 200 ms: show a centered 20 px spinner and `Building mind map…`.
- Maintain toolbar shell so mode/source actions do not jump.

### Diagnostic

- Use a 560 px card near top center, not a full-screen red page.
- Left danger stripe 3 px; title, diagnostic code, line number, plain-language explanation, and recovery action.
- Raw source excerpt uses Obsidian monospace font, maximum five lines, HTML-escaped through DOM text APIs.

## 9. Responsive and mobile behavior

- Under 720 px width, hide toolbar filename and tool labels; retain icons/tooltips.
- Under 520 px, Outline uses 16 px horizontal padding and 20 px indentation.
- On mobile, hide drag handles and structural add/delete controls that are not supported; keep fold and link actions.
- Map tool rail collapses to Select/Pan/Fold; zoom cluster retains Fit, minus, plus.
- Touch targets are at least 40 × 40 px even when visual icons are 32 px.
- A two-finger gesture zooms; one-finger drag pans when Pan is active.

## 10. Visual QA checklist

- Compare light-mode screenshot at 100% zoom against the supplied Whimsical reference for canvas density, root size, branch balance, connector curvature, node typography, and control placement.
- Verify ten first-level branches are distinguishable but the page remains calm.
- Verify no branch color is used for body text where contrast drops below 4.5:1; branch color belongs to rules, dots, connectors, and accents.
- Verify dark mode retains hierarchy and contrast without neon glow.
- Verify long Chinese and English labels wrap without overlapping connectors.
- Verify images never overlap siblings or force unbounded layout width.
- Verify focus, hover, selected, editing, dragging, invalid drop, missing image, loading, and diagnostic states.
- Verify at 125% and 150% UI zoom; controls remain aligned and map fit uses actual measured boxes.
- Verify popout windows use the correct document and theme classes.
- Verify reduced-motion mode.
