---
title: Native Mindmap Markdown contract
date: 2026-08-16
status: normative
tags:
  - product/spec
  - obsidian/markdown
---

# Native Mindmap Markdown contract

> [!danger] Release blocker
> This contract is normative. A structural edit that cannot satisfy every preservation invariant must be rejected and leave the source unchanged.

## 1. Ownership model

Markdown owns all durable content:

- root label;
- node label and body;
- child order and parent-child relationships;
- wiki links, embeds, inline formatting, and block IDs.

The plugin may persist only presentation state outside Markdown: active visual mode, folded nodes, selected node, pan, zoom, and user preferences. Clearing plugin data may reset presentation but must never remove content or alter the tree.

## 2. Canonical grammar

The following is canonical output:

```markdown
---
tags:
  - mindmap
---

# Root label

- Node A
  - Node A.1
    ![[image.png|320]]
  - Node A.2 with [[Note|alias]]
- Node B
```

### 2.1 Document structure

```text
document       := frontmatter? trigger-line? blank* root-heading root-body? tree appendix?
frontmatter    := YAML block containing the mindmap tag
trigger-line   := standalone inline #mindmap tag
root-heading   := exactly one ATX H1
root-body      := non-structural blocks between H1 and tree
tree           := exactly one top-level unordered-list block
appendix       := non-structural blocks after tree, preserved and source-edited only
```

Rules:

- YAML `tags: [mindmap]`, YAML list form, or a standalone inline `#mindmap` triggers the plugin.
- The first structural heading must be an ATX H1: `# Label`. Setext H1 is invalid for v1.
- A second H1 anywhere in the file is a blocking `MULTIPLE_ROOTS` diagnostic.
- The first top-level unordered list after the H1 is the tree.
- A second top-level unordered-list block outside the first tree is a blocking `MULTIPLE_TREES` diagnostic.
- Root body and appendix bytes are preserved and rendered only in Outline; editing them requires Markdown source.
- Ordered lists, blockquotes, tables, and code blocks may appear in a node body but do not create nodes. Task lists are unordered lists in CommonMark and are therefore structural/ambiguous in this grammar; v1 rejects a direct task list inside a node body with `UNSUPPORTED_TASK_LIST`.

### 2.2 Node structure

```text
node := unordered-list-item
label := source text on the marker's first physical line
body := direct non-list blocks inside the item
children := zero or one direct unordered-list block inside the item
```

Rules:

- Supported markers are `-`, `*`, and `+`.
- The label is the raw source after the list marker on the first physical line. Display rendering may interpret inline Markdown; edit mode shows the raw label.
- An empty label is permitted only as a transient newly-created node. Saving an empty existing node is rejected or deletes that node according to the interaction command.
- One direct child list is supported. Two child list blocks separated by body content produce blocking `MULTIPLE_CHILD_LISTS` because subtree move semantics would be ambiguous.
- Node body bytes move with the node subtree. V1 visual views render body content in Outline but edit it only through Markdown source.
- A skipped visual depth is impossible in a parsed list tree; inconsistent indentation that CommonMark cannot assign unambiguously produces `INVALID_INDENTATION`.

## 3. Accepted source variations

The parser accepts and preserves:

- LF or CRLF, detected from the first newline and retained for inserted lines;
- two-space, four-space, or other CommonMark-valid indentation;
- `-`, `*`, or `+` markers mixed across different parents;
- bold, italic, inline code, tags, wiki links, Markdown links, and direct image embeds in labels;
- fenced code blocks containing characters that resemble headings or list markers;
- Unicode, emoji, combining characters, and CJK punctuation;
- YAML property ordering and formatting exactly as written.

New nodes copy the selected sibling's marker and indentation unit. If no sibling exists, they copy the parent's child style. If neither exists, use `-` and two spaces per depth.

## 4. Source-positioned model

```ts
type SourceRange = { from: number; to: number };

interface MindmapDocument {
  source: string;
  eol: "\n" | "\r\n";
  frontmatterRange?: SourceRange;
  triggerRange?: SourceRange;
  root: MindmapNode;
  treeRange: SourceRange;
  diagnostics: Diagnostic[];
}

interface MindmapNode {
  ephemeralKey: string;
  depth: number;
  marker?: "-" | "*" | "+";
  indent: string;
  labelRaw: string;
  labelRange: SourceRange;
  itemRange: SourceRange;
  subtreeRange: SourceRange;
  bodyRanges: SourceRange[];
  children: MindmapNode[];
}
```

`ephemeralKey` exists only to map selection/fold state across reparses. Build it from stable local evidence such as ancestor label hashes, sibling ordinal, and nearby source context. It is not written to Markdown and is never treated as durable identity.

All offsets are UTF-16 string offsets because JavaScript string slicing and DOM selection use UTF-16. Tests must include surrogate pairs and combining characters.

## 5. Diagnostics

| Code | Blocking | Meaning | Recovery |
|---|---:|---|---|
| `MISSING_ROOT` | Yes | No ATX H1 after trigger/frontmatter | Initialize or open source |
| `MULTIPLE_ROOTS` | Yes | More than one H1 | Open source and demote/remove extra H1 |
| `MISSING_TREE` | No for empty state | No top-level unordered list | Initialize first node |
| `MULTIPLE_TREES` | Yes | More than one structural top-level list | Merge lists in source |
| `MULTIPLE_CHILD_LISTS` | Yes | A node owns multiple child-list blocks | Merge child lists in source |
| `UNSUPPORTED_TASK_LIST` | Yes | A direct task list would be indistinguishable from child nodes | Convert it to plain body text or ordinary child nodes |
| `INVALID_INDENTATION` | Yes | Parser cannot assign a stable parent | Fix indentation in source |
| `MALFORMED_FRONTMATTER` | Yes | YAML frontmatter cannot be safely interpreted | Repair YAML in source |
| `ROOT_OPERATION` | Command rejection | Attempt to delete/move/indent root | Keep source; announce rejection |
| `CYCLE_OPERATION` | Command rejection | Target is self or descendant | Keep source; announce rejection |
| `STALE_DOCUMENT` | Command rejection | Command references an earlier parse revision | Reparse and ask user to retry |
| `TRANSACTION_INVALID` | Yes until reload | Output fails reparse/invariants | Roll back exact source and show error |

The diagnostic view never writes automatically. `Initialize` is an explicit user command and may only run for `MISSING_ROOT` or `MISSING_TREE` when doing so cannot overwrite existing structural content.

## 6. Transaction contract

```ts
type TreeCommand =
  | { type: "rename"; nodeKey: string; labelRaw: string }
  | { type: "insertSibling"; nodeKey: string; position: "before" | "after"; labelRaw: string }
  | { type: "insertChild"; nodeKey: string; labelRaw: string }
  | { type: "delete"; nodeKey: string }
  | { type: "indent"; nodeKey: string }
  | { type: "outdent"; nodeKey: string }
  | { type: "move"; nodeKey: string; targetKey: string; zone: "before" | "child" | "after" };

interface TransactionResult {
  source: string;
  document: MindmapDocument;
  changedRangesBefore: SourceRange[];
  changedRangesAfter: SourceRange[];
  selectionKey?: string;
  inverse: SourceTransaction;
}
```

### 6.1 Universal algorithm

Every command follows this order:

1. Verify the command's parse revision and resolve all node keys.
2. Validate root, cycle, parent, sibling, and ambiguity constraints.
3. Produce a minimal set of non-overlapping source edits.
4. Apply edits from highest offset to lowest.
5. Reparse the complete output.
6. Compare the resulting tree with the command's intended structural result.
7. Verify byte-preservation outside declared edit ranges.
8. Return the transaction and exact inverse only if every check passes.
9. On failure, return the original source and `TRANSACTION_INVALID`.

### 6.2 Rename

- Replace only `labelRange`.
- Reject newline characters in v1 label edits. Shift+Enter visual breaks are stored as `<br>` on the same physical line.
- Preserve marker, indentation, body, child list, trailing spaces outside the label range, and EOL.

### 6.3 Insert

- Sibling insertion uses the sibling's indent, marker, and EOL.
- Child insertion uses the existing child-list style; otherwise use parent indent plus inferred indentation unit.
- Inserted label is raw Markdown and must not contain a newline.
- A child inserted into a node with body content is placed after body and before the next sibling, using valid CommonMark indentation.

### 6.4 Delete

- Delete the complete `subtreeRange`, including node body and descendants.
- Consume at most one adjacent blank line introduced solely by the deleted item.
- Never delete root, frontmatter, root body, appendix, or sibling bytes.

### 6.5 Move, indent, and outdent

- Extract the exact subtree slice.
- Remove it before computing the destination offset.
- Calculate old and new base indentation prefixes.
- Rewrite only the leading indentation corresponding to the subtree's base-depth delta on each physical line; preserve all relative indentation inside the subtree.
- Do not interpret indentation inside fenced code separately; shifting the whole subtree uniformly preserves its relative code indentation.
- Insert before/after the target subtree or inside the target's child-list position according to the drop zone.
- Reparse and verify that every moved node retains its body and relative descendant hierarchy.

Indent is equivalent to moving the node as the last child of its previous sibling. Outdent is equivalent to moving it immediately after its parent. Both reject when the required target does not exist.

## 7. History and external changes

- A history entry stores exact source before/after, declared ranges, semantic command label, and best-effort selection mapping.
- Undo applies the exact inverse source transaction, then reparses.
- Redo applies the original transaction only if the current source hash equals the expected precondition.
- `setViewData` from an external change starts a new revision. Clear redo; preserve undo only when entries still have an exact source-hash precondition, otherwise clear both stacks.
- Never merge an unfinished contenteditable value with an external source revision. Cancel the field edit and keep the external file.

## 8. Preservation test oracle

For each transaction, construct the complement of `changedRangesBefore` over the input and the complement of `changedRangesAfter` over the output. Concatenating the unchanged segments in order must produce identical byte sequences.

In addition, the test suite asserts:

- inverse transaction returns the exact input string;
- YAML bytes are unchanged unless the explicit create-file/initialize command created them;
- wiki-link and embed bytes are unchanged unless their node label was explicitly renamed;
- CRLF never becomes LF;
- source ending with or without a final newline retains that choice unless the affected insertion is at EOF and the canonical node requires one.

## 9. Examples

### Valid: body and child list

```markdown
# Project

- Research [[Sources]]
  Supporting note shown in Outline.

  ![[research-board.png|360]]

  - Interviews
  - Desk research
```

### Invalid: two structural trees

```markdown
# Project

- Branch one

Paragraph outside the first tree.

- Branch two
```

This produces `MULTIPLE_TREES`; the paragraph and both lists remain untouched.

### Valid trigger styles

```yaml
---
tags: [mindmap, project]
---
```

or:

```markdown
#mindmap

# Root
```

The YAML form is canonical because it does not appear in the visible node content.
