/**
 * Fixture manifest. Every fixture is asserted by the M0 gate to exist,
 * be unique, and declare stable diagnostic codes. The M1 engine asserts
 * real parse outcomes against this manifest.
 */
import type { DiagnosticCode } from "@/markdown/types";

export interface ExpectedNode {
  label: string;
  children?: ExpectedNode[];
}

export interface Fixture {
  name: string;
  file: string;
  valid: boolean;
  /** Diagnostic codes the parser must report (exact set). */
  expectedCodes: DiagnosticCode[];
  /** Pre-order label tree for valid fixtures. */
  expectedTree?: ExpectedNode;
  description: string;
}

const t = (label: string, children?: ExpectedNode[]): ExpectedNode =>
  children ? { label, children } : { label };

export const FIXTURES: Fixture[] = [
  {
    name: "yaml-tag-canonical",
    file: "valid/yaml-tag-canonical.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Central topic", [
      t("First branch", [t("Child with [[Related note]]")]),
      t("Second branch"),
    ]),
    description: "Canonical YAML tag template from the design specification §5.",
  },
  {
    name: "inline-tag",
    file: "valid/inline-tag.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Root", [t("Alpha", [t("Alpha one")]), t("Beta")]),
    description: "Standalone inline #mindmap trigger tag before the H1.",
  },
  {
    name: "no-tag",
    file: "valid/no-tag.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Root", [t("Alpha", [t("Alpha one")]), t("Beta")]),
    description: "Structure identical to inline-tag but untagged; parsing is tag-independent.",
  },
  {
    name: "unicode",
    file: "valid/unicode.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("项目规划 🚀", [
      t("需求调研（café naïve）", [
        t("用户访谈 [[用户研究|访谈记录]]"),
        t("竞品分析"),
      ]),
      t("架构设计", [
        t("[[System Design#性能|性能预算]]"),
        t("[[Notes^block-1|块引用]]"),
        t("👨‍👩‍👧‍👦 组合 emoji 与 CJK 标点、组合字符 é 节点"),
      ]),
      t("备忘 [[Plain link]] 与 [[Folder/Note|路径别名]]"),
    ]),
    description: "Chinese, emoji ZWJ family, combining characters, aliases, heading and block links.",
  },
  {
    name: "markers-mixed",
    file: "valid/markers-mixed.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Root", [
      t("Dash child", [
        t("Star grandchild under two spaces", [t("Plus great-grandchild")]),
      ]),
      t("Another dash sibling", [
        t("Star child of another dash", [
          t("Plus great-grandchild two", [t("Back to dash at depth four")]),
        ]),
      ]),
    ]),
    description: "Mixed -, * and + markers across parent-child edges with two- and four-space nesting.",
  },
  {
    name: "fenced-code",
    file: "valid/fenced-code.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Root", [t("Node with code"), t("After code")]),
    description: "Fenced code containing fake headings and list markers stays node body.",
  },
  {
    name: "image-embeds",
    file: "valid/image-embeds.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Root", [t("Screenshot"), t("Wide image"), t("Missing sibling")]),
    description:
      "Direct image embeds as paragraph-continuation body: width, widthxheight, bare, and missing-file forms.",
  },
  {
    name: "node-body",
    file: "valid/node-body.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Project", [
      t("Research [[Sources]]", [t("Interviews"), t("Desk research")]),
      t("Ship"),
    ]),
    description: "Contract §9: paragraph body, image body, then one child list.",
  },
  {
    name: "root-body-appendix",
    file: "valid/root-body-appendix.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("Root", [t("Branch")]),
    description: "Root body paragraph before the tree and an H2 appendix after it.",
  },
  {
    name: "empty-tree",
    file: "valid/empty-tree.md",
    valid: true,
    expectedCodes: ["MISSING_TREE"],
    expectedTree: t("Only a root"),
    description: "Trigger present, H1 present, no list: non-blocking empty state.",
  },
  {
    name: "crlf",
    file: "valid/crlf.md",
    valid: true,
    expectedCodes: [],
    expectedTree: t("项目规划 🚀", [
      t("第一个分支", [t("子节点 [[用户研究|访谈]]")]),
      t("第二个分支"),
    ]),
    description: "CRLF line endings detected and retained.",
  },
  {
    name: "missing-root",
    file: "invalid/missing-root.md",
    valid: false,
    expectedCodes: ["MISSING_ROOT"],
    description: "No ATX H1 anywhere in the document.",
  },
  {
    name: "multiple-roots",
    file: "invalid/multiple-roots.md",
    valid: false,
    expectedCodes: ["MULTIPLE_ROOTS"],
    description: "Two H1 headings.",
  },
  {
    name: "multiple-trees",
    file: "invalid/multiple-trees.md",
    valid: false,
    expectedCodes: ["MULTIPLE_TREES"],
    description: "Contract §9: two structural top-level lists separated by a paragraph.",
  },
  {
    name: "multiple-child-lists",
    file: "invalid/multiple-child-lists.md",
    valid: false,
    expectedCodes: ["MULTIPLE_CHILD_LISTS"],
    description: "One node owning two child-list blocks separated by body content.",
  },
  {
    name: "task-list",
    file: "invalid/task-list.md",
    valid: false,
    expectedCodes: ["UNSUPPORTED_TASK_LIST"],
    description: "Direct task list inside a node body is structurally ambiguous.",
  },
  {
    name: "setext-root",
    file: "invalid/setext-root.md",
    valid: false,
    expectedCodes: ["MISSING_ROOT"],
    description: "Setext H1 is not a structural root in v1.",
  },
  {
    name: "malformed-frontmatter",
    file: "invalid/malformed-frontmatter.md",
    valid: false,
    expectedCodes: ["MALFORMED_FRONTMATTER"],
    description: "Unclosed YAML flow sequence in tags.",
  },
  {
    name: "malformed-frontmatter-unclosed",
    file: "invalid/malformed-frontmatter-unclosed.md",
    valid: false,
    expectedCodes: ["MALFORMED_FRONTMATTER"],
    description: "Frontmatter fence never closes.",
  },
  {
    name: "invalid-indentation",
    file: "invalid/invalid-indentation.md",
    valid: false,
    expectedCodes: ["INVALID_INDENTATION"],
    description: "One-space staircase: CommonMark merges the lines into sibling items at differing marker columns.",
  },
];
