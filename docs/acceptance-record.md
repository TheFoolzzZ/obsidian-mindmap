# Native Mindmap — v1 acceptance record

Recorded against the authoritative design specification
(`docs/plans/2026-08-16-obsidian-whimsical-mindmap-design.md`), the Markdown
contract (`docs/specs/markdown-contract.md`), and the UI system
(`docs/specs/whimsical-ui-system.md`). Evidence refers to the automated suite
(`pnpm test`, 11 files / 180 tests) unless marked manual.

## Functional requirements (FR-001 … FR-017, all P0)

| Req | Result | Evidence |
| --- | --- | --- |
| FR-001 tag routing | Pass | `tests/m2-view-routing.test.ts` — tagged file opens the plugin view, untagged stays native, inline tag parity. |
| FR-002 public TextFileView, no `.md` claim | Pass | `registerView` only; `tests/m5-release.test.ts` asserts the bundle never calls `registerExtensions`. |
| FR-003 mode switching without loops | Pass | m2 source-switch tests (session bypass + tag-removal hand-back). |
| FR-004 H1 + nested list parsing | Pass | `tests/m1-parse.test.ts`, property tests over generated trees. |
| FR-005 label editing preserves bytes | Pass | m1 transaction suite + m3/m4 edit round-trips asserting exact file bytes. |
| FR-006 full structural command set | Pass | m1 transactions (insert sibling/child, delete, indent/outdent, move, reparent) with intended-tree verification. |
| FR-007 fold is view-local | Pass | m3/m4 fold tests assert zero save requests and unchanged file bytes. |
| FR-008 transaction undo/redo | Pass | m1 history + m3/m4 undo/redo exact-byte tests (toolbar and map zoom cluster). |
| FR-009 wikilinks render and navigate | Pass | m3 link tests assert `openLinkText(target, sourcePath)` with raw targets; map renders link styling. |
| FR-010 `[[` suggestions | Pass | m3 suggestion test drives the input through the mock vault. |
| FR-011 outline image embeds | Pass | m3 embed tests (present/missing/width syntax). |
| FR-012 map thumbnails bounded | Pass | m4 thumbnail test (≤96×72, `+N` overflow, deterministic measure with thumb height). |
| FR-013 autosave via `requestSave` | Pass | every mutation test awaits `view.save()` before reading the vault; request/save distinction asserted in m2. |
| FR-014 external change handling | Pass | m2 external-write tests; inline-edit cancellation covered in m3. |
| FR-015 recovery states | Pass | empty/invalid/save-error rendering in m2; diagnostics block editing (read-only fail-closed) in m1/m2. |
| FR-016 create-from-folder/palette | Pass | m2 creation tests including collision-safe naming. |
| FR-017 keyboard-only operation | Pass | m3 outline keyboard matrix; m4 map matrix (arrows/Enter/Tab/Space/F2/Delete). |

## Milestone gates (§11)

- **M0** scaffolding: build/lint/typecheck gates in CI commands; manifest and
  token layers complete.
- **M1** engine: parse + transactions + history — byte-identity and property
  suites green.
- **M2** shell + routing: 97-test gate passed (view lifecycle, routing,
  persistence, diagnostics).
- **M3** outline: full keyboard matrix, drag zones, links/embeds, suggestions;
  gate passed at 112 total.
- **M4** mind map: cross-view parity, deterministic layout snapshots
  (root-at-origin, balanced sides, 72 px root gap, fold exclusion), 500-node
  budgets (parse ≤100 ms, layout+render ≤1000 ms warm, edit ≤200 ms via M1),
  CSS-cascade contract coverage, and real Obsidian light-theme visual QA —
  148 total, all green.
- **M5** release: manifest/version/artifact consistency, complete CSS scoping
  beneath `.native-mindmap`, dark theme block, reduced-motion rules,
  README/CHANGELOG/privacy statement, zero lint errors and warnings.

## Release blockers (AGENTS.md)

- Byte-preservation + fail-closed: enforced by the m1 suite; no
  whole-document stringify exists in the transaction path.
- Public APIs only, `TextFileView` base, `isDesktopOnly: false`: asserted in
  `tests/m5-release.test.ts`.
- Markdown as sole source of truth: pan/zoom/fold/selection live in view
  state only (`getState`/`setState` round-trip test in m4).
- No network, telemetry, AI, free-form coordinates, arbitrary edges, or
  transclusion: static bundle checks + feature audit of shipped views.
- CSS scoping: every selector verified beneath `.native-mindmap` (or dark
  theme override / keyframe steps).

## Real-vault verification — 2026-08-17

Verified in Obsidian 1.13.7 against `00_intro/new mindmap.md` in The Fool's
Library after installing the built `main.js`, `styles.css`, and manifest:

- a note carrying the `mindmap` property routes automatically after the
  native file-open layout settles;
- Outline renders parent/child rows vertically with indentation and guides;
- Mind map renders the dotted canvas, white root card, colored cubic branch
  connectors, colored node rules, floating tool rail, and zoom cluster;
- switching Outline → Mind map preserves the five-node hierarchy;
- the source note remained native Markdown and was restored to its original
  `20 words / 31 characters` after the debugging smoke.

## Post-refactor real-vault smoke — 2026-08-23

Verified the Ponytail cleanup build in Obsidian 1.13.7 against a representative
four-level, mindmap-tagged note in a local test vault. The installed `main.js`,
`manifest.json`, and `styles.css` hashes matched the current branch artifacts.

- the `mindmap` property routed the note to the Native Mindmap view;
- Mind map rendered the complete four-level hierarchy, wikilink chip, colored
  connectors, tool rail, and zoom controls;
- Outline preserved the same hierarchy and supported collapse/expand;
- Mind map fold-all/unfold, Select/Pan switching, zoom-out, and reset-to-100%
  completed without errors;
- Open Markdown source returned to the native editor, and Back returned to the
  Mind map view;
- the source SHA-256 matched before and after the smoke.

## Tab-indentation regression — 2026-08-23

Verified in Obsidian 1.13.7 that pressing Tab on a node whose Markdown marker
is indented with a literal tab creates an editable grandchild without a parse
error. Undo restored the exact source hash. Transaction- and Outline-level
regression tests cover the same path, including Backspace removal of the
transient empty child with exact source restoration.

Still required before a public release claim: dark-theme, popout-window,
mobile, and screen-reader manual passes. These are not represented as complete
by the desktop light-theme evidence above.
