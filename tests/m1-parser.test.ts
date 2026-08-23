/**
 * Milestone 1: parser fixtures. Every fixture in the manifest must parse to
 * the expected tree or produce exactly the declared diagnostic codes.
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parseMindmap } from "@/markdown/parse";
import { FIXTURES, type ExpectedNode } from "./fixtures/manifest";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function readFixture(file: string): string {
  return readFileSync(join(fixturesDir, file), "utf8");
}

function toActualTree(node: {
  labelRaw: string;
  children: unknown[];
}): ExpectedNode {
  const children = (
    node.children as { labelRaw: string; children: unknown[] }[]
  ).map(toActualTree);
  return children.length
    ? { label: node.labelRaw, children }
    : { label: node.labelRaw };
}

describe("milestone 1: parser fixtures", () => {
  for (const fixture of FIXTURES) {
    it(`${fixture.name}: ${fixture.description}`, () => {
      const source = readFixture(fixture.file);
      const result = parseMindmap(source);

      if (fixture.valid) {
        expect(result.ok, JSON.stringify(result)).toBe(true);
        if (!result.ok) return;
        const document = result.document;
        expect(
          document.diagnostics.map((d) => d.code).sort(),
        ).toEqual([...fixture.expectedCodes].sort());
        expect(toActualTree(document.root)).toEqual(fixture.expectedTree);
      } else {
        expect(result.ok).toBe(false);
        if (result.ok) return;
        expect(result.diagnostics.map((d) => d.code).sort()).toEqual(
          fixture.expectedCodes.slice().sort(),
        );
        for (const d of result.diagnostics) {
          expect(d.blocking).toBe(true);
          expect(d.message.length).toBeGreaterThan(0);
        }
      }
    });
  }

  it("root heading label range points at the raw label", () => {
    const result = parseMindmap("#  Hello mindmap  \n\n- A\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.root.labelRaw).toBe("Hello mindmap");
    expect(
      result.document.source.slice(
        result.document.root.labelRange.from,
        result.document.root.labelRange.to,
      ),
    ).toBe("Hello mindmap");
  });

  it("preserves eol for CRLF documents", () => {
    const result = parseMindmap("# R\r\n\r\n- A\r\n  - B\r\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.eol).toBe("\r\n");
  });

  it("reports line numbers on diagnostics", () => {
    const result = parseMindmap("# A\n\n- x\n\ntext\n\n- y\n");
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.diagnostics[0].code).toBe("MULTIPLE_TREES");
    expect(result.diagnostics[0].line).toBe(7);
  });

  it("treats empty label as transient-valid", () => {
    const result = parseMindmap("# R\n\n- \n- B\n");
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.document.root.children[0].labelRaw).toBe("");
    expect(result.document.root.children[1].labelRaw).toBe("B");
  });
});
