/**
 * Milestone 0 gate: fixtures compile; invalid examples declare stable
 * diagnostic codes; fixture bytes are well-formed. No plugin view exists
 * yet (enforced procedurally: main.ts registers nothing).
 */
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FIXTURES } from "./fixtures/manifest";
import {
  ALL_DIAGNOSTIC_CODES,
  BLOCKING_DIAGNOSTIC_CODES,
} from "@/markdown/types";

const fixturesDir = join(dirname(fileURLToPath(import.meta.url)), "fixtures");

function readFixture(file: string): string {
  return readFileSync(join(fixturesDir, file), "utf8");
}

describe("milestone 0 gate: fixture corpus", () => {
  it("has a non-empty corpus", () => {
    expect(FIXTURES.length).toBeGreaterThanOrEqual(20);
  });

  it("has unique fixture names and files", () => {
    const names = FIXTURES.map((f) => f.name);
    const files = FIXTURES.map((f) => f.file);
    expect(new Set(names).size).toBe(names.length);
    expect(new Set(files).size).toBe(files.length);
  });

  it("covers every §11.1 scenario family", () => {
    const all = FIXTURES.map((f) => `${f.name} ${f.description}`).join("\n");
    for (const keyword of [
      "YAML",
      "inline",
      "CRLF",
      "Chinese",
      "marker",
      "Fenced",
      "width",
      "body",
      "appendix",
      "root",
      "H1",
      "top-level lists",
      "child-list",
      "task",
      "Setext",
      "frontmatter",
      "staircase",
    ]) {
      expect(all).toContain(keyword);
    }
  });

  it("every fixture exists, is non-empty, and ends with a newline", () => {
    for (const fixture of FIXTURES) {
      const text = readFixture(fixture.file);
      expect(text.length, fixture.file).toBeGreaterThan(0);
      expect(text.endsWith("\n") || text.endsWith("\r\n"), fixture.file).toBe(true);
    }
  });

  it("is UTF-8 round-trip stable", () => {
    for (const fixture of FIXTURES) {
      const text = readFixture(fixture.file);
      const reencoded = Buffer.from(text, "utf8").toString("utf8");
      expect(reencoded, fixture.file).toBe(text);
    }
  });

  it("declares only stable diagnostic codes", () => {
    const stable = new Set<string>(ALL_DIAGNOSTIC_CODES);
    for (const fixture of FIXTURES) {
      for (const code of fixture.expectedCodes) {
        expect(stable.has(code), `${fixture.file}: ${code}`).toBe(true);
      }
    }
  });

  it("valid fixtures never declare blocking codes", () => {
    for (const fixture of FIXTURES) {
      if (!fixture.valid) continue;
      for (const code of fixture.expectedCodes) {
        expect(
          BLOCKING_DIAGNOSTIC_CODES.has(code),
          `${fixture.file}: ${code}`,
        ).toBe(false);
      }
      expect(fixture.expectedTree, fixture.file).toBeDefined();
    }
  });

  it("invalid fixtures declare at least one code", () => {
    for (const fixture of FIXTURES) {
      if (fixture.valid) continue;
      expect(fixture.expectedCodes.length, fixture.file).toBeGreaterThan(0);
      expect(fixture.expectedTree, fixture.file).toBeUndefined();
    }
  });

  it("crlf fixture uses real CRLF bytes only", () => {
    const text = readFixture("valid/crlf.md");
    expect(text).toContain("\r\n");
    const withoutCrlf = text.split("\r\n").join("");
    expect(withoutCrlf).not.toContain("\r");
    expect(withoutCrlf).not.toContain("\n");
  });

  it("other fixtures contain no stray carriage returns", () => {
    for (const fixture of FIXTURES) {
      if (fixture.file === "valid/crlf.md") continue;
      expect(readFixture(fixture.file), fixture.file).not.toContain("\r");
    }
  });
});
