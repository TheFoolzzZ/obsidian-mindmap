/**
 * Rendering-contract checks for the real CSS cascade.
 *
 * DOM-only interaction tests cannot catch selectors that parse but never
 * match the view root. These checks enforce the selector/declaration contract
 * behind custom-property inheritance because the canvas, connectors, and
 * cards all depend on tokens being attached to `.native-mindmap`.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const css = readFileSync(`${process.cwd()}/styles.css`, "utf8");

interface CssRule {
  selector: string;
  declarations: string;
}

function rules(): CssRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
  return Array.from(withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g), (match) => ({
    selector: match[1].trim().replace(/\s+/g, " "),
    declarations: match[2].trim(),
  })).filter((rule) => !rule.selector.startsWith("@") && !/^(from|to|\d+%)$/.test(rule.selector));
}

describe("milestone 4: real CSS cascade contract", () => {
  it("attaches the visual token layers to the actual view root", () => {
    const rootRules = rules().filter((rule) => rule.selector === ".native-mindmap");
    const declarations = rootRules.map((rule) => rule.declarations).join("\n");

    expect(declarations).toContain("--nmm-canvas-bg:");
    expect(declarations).toContain("--nmm-surface:");
    expect(declarations).toContain("--nmm-branch-magenta: #ae3fca");
  });

  it("does not accidentally turn the root selector into a descendant selector", () => {
    const duplicatedRootScopes = rules().filter((rule) =>
      /\.native-mindmap\s+\.native-mindmap(?:\b|[.:#[])/.test(rule.selector),
    );
    expect(duplicatedRootScopes).toEqual([]);
  });

  it("keeps nested outline groups below their parent row", () => {
    const rowRule = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline-row",
    );

    expect(rowRule?.declarations).toMatch(/display:\s*block\s*;/);
  });

  it("scopes outline chrome so map node type stays frozen", () => {
    const depth0 = rules().find(
      (rule) => rule.selector === ".native-mindmap .nmm-map-node.nmm-map-depth-0",
    );
    const depth1 = rules().find(
      (rule) => rule.selector === ".native-mindmap .nmm-map-node.nmm-map-depth-1",
    );
    expect(depth0?.declarations).toMatch(/font-size:\s*24px/);
    expect(depth1?.declarations).toMatch(/font-size:\s*18px/);

    const outlineRules = rules().filter(
      (rule) => /\.nmm-outline/.test(rule.selector) && !rule.selector.includes("is-reduced-motion"),
    );
    expect(outlineRules.length).toBeGreaterThan(0);
    for (const rule of outlineRules) {
      expect(rule.selector).toContain("native-mindmap-outline-stage");
    }
  });

  it("routes the outline guide through the fold column, not the grip", () => {
    const guide = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline-group::before",
    );
    expect(guide?.declarations).toContain("--nmm-outline-grip-width");
    expect(guide?.declarations).toContain("--nmm-outline-fold-width");
  });

  it("knocks the outline guide out around fold markers so the stroke resumes after", () => {
    const dot = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline-dot",
    );
    const chevron = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline-chevron",
    );
    expect(dot?.declarations).toMatch(/box-shadow:\s*0 0 0 6px var\(--nmm-outline-knockout\)/);
    expect(chevron?.declarations).toMatch(/box-shadow:\s*0 0 0 4px var\(--nmm-outline-knockout\)/);
  });

  it("scales the outline with transform so overflow can scroll from center", () => {
    const outline = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline",
    );
    const stage = rules().find((rule) => rule.selector === ".native-mindmap-outline-stage");
    expect(outline?.declarations).toMatch(/transform-origin:\s*top center/);
    expect(outline?.declarations).not.toMatch(/transition:\s*transform/);
    expect(outline?.declarations).not.toMatch(/(?:^|;)\s*zoom:/);
    expect(outline?.declarations).not.toMatch(/content-visibility/);
    expect(stage?.declarations).toMatch(/overflow:\s*auto/);

    const sizer = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline-sizer",
    );
    expect(sizer?.declarations).not.toMatch(/overflow:\s*hidden/);
    expect(sizer?.declarations).not.toMatch(/transition:\s*width/);
  });

  it("gives map labels a branch-colored hover frame that wraps the full text", () => {
    const editingNode = rules().find(
      (rule) => rule.selector === '.native-mindmap .nmm-map-node[aria-editing="true"]',
    );
    const editingSelected = rules().find(
      (rule) =>
        rule.selector ===
        '.native-mindmap .nmm-map-node[aria-editing="true"].is-selected',
    );
    const label = rules().find((rule) => rule.selector === ".native-mindmap .nmm-map-label");
    const hoverFrame = rules().find(
      (rule) =>
        rule.selector ===
        ".native-mindmap .nmm-map-node:not(.nmm-map-depth-0) .nmm-map-label:hover, .native-mindmap .nmm-map-node:not(.nmm-map-depth-0)[aria-editing=\"true\"] .nmm-map-label",
    );
    const editor = rules().find(
      (rule) =>
        rule.selector ===
        ".native-mindmap .nmm-map-editor, .native-mindmap .nmm-map-editor[type=\"text\"], .native-mindmap textarea.nmm-map-editor",
    );
    expect(editingNode?.declarations).toMatch(/outline:\s*none/);
    expect(editingSelected?.declarations).toMatch(/outline:\s*none/);
    expect(label?.declarations).toMatch(/white-space:\s*pre-wrap/);
    expect(hoverFrame?.declarations).toMatch(/outline-color:\s*var\(--nmm-branch-active\)/);
    expect(editor?.declarations).toMatch(/border:\s*none/);
    expect(editor?.declarations).toMatch(/overflow:\s*visible/);
    expect(editor?.declarations).toMatch(/height:\s*auto/);
    expect(editor?.declarations).toMatch(/white-space:\s*pre-wrap/);
    expect(editor?.declarations).toMatch(/resize:\s*none/);
    expect(css).not.toMatch(
      /\.nmm-map-node\[aria-editing="true"\] \.nmm-map-label[\s\S]{0,80}box-shadow:\s*0 0 0 2px/,
    );
  });

  it("gives the outline editor a single text-colored border", () => {
    const editingLabel = rules().find(
      (rule) =>
        rule.selector ===
        ".native-mindmap-outline-stage .nmm-outline-row[aria-editing=\"true\"] .nmm-outline-label",
    );
    const editor = rules().find(
      (rule) =>
        rule.selector ===
        ".native-mindmap-outline-stage .nmm-outline-editor, .native-mindmap-outline-stage .nmm-outline-editor[type=\"text\"], .native-mindmap-outline-stage textarea.nmm-outline-editor",
    );
    expect(editingLabel?.declarations).not.toMatch(/box-shadow:\s*0/);
    expect(editor?.declarations).toMatch(/border:\s*1px solid var\(--nmm-text-primary\)/);
    expect(editor?.declarations).toMatch(/background:\s*transparent/);
    expect(editor?.declarations).toMatch(/width:\s*auto/);
    expect(editor?.declarations).toMatch(/white-space:\s*pre-wrap/);
    expect(editor?.declarations).toMatch(/overflow-wrap:\s*anywhere/);
    expect(editor?.declarations).not.toMatch(/(?<!max-)width:\s*100%/);

    const outlineLabel = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline-label",
    );
    expect(outlineLabel?.declarations).toMatch(/flex:\s*1 1 0%/);
    expect(outlineLabel?.declarations).toMatch(/min-width:\s*0/);
    expect(outlineLabel?.declarations).toMatch(/overflow-wrap:\s*anywhere/);
    expect(outlineLabel?.declarations).not.toMatch(/width:\s*max-content/);

    const rowMain = rules().find(
      (rule) => rule.selector === ".native-mindmap-outline-stage .nmm-outline-row-main",
    );
    expect(rowMain?.declarations).toMatch(/align-items:\s*center/);
  });
});
