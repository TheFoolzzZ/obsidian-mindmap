/**
 * Milestone 5: hardening and release (design spec §11.4).
 *
 * Static packaging gates: manifest correctness, version consistency,
 * CSS scoping beneath `.native-mindmap` with a dark theme, artifact
 * presence, and release documentation. These encode the release blockers
 * from AGENTS.md (scoped CSS, public API surface, no persistence of view
 * state into documents) as executable checks.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const pkg = JSON.parse(readFileSync(`${process.cwd()}/package.json`, "utf8")) as {
  version: string;
  main: string;
};
const manifest = JSON.parse(readFileSync(`${process.cwd()}/manifest.json`, "utf8")) as {
  id: string;
  name: string;
  version: string;
  minAppVersion: string;
  isDesktopOnly: boolean;
  description: string;
  author: string;
};
const versions = JSON.parse(readFileSync(`${process.cwd()}/versions.json`, "utf8")) as Record<
  string,
  string
>;
const css = readFileSync(`${process.cwd()}/styles.css`, "utf8");
const mainJs = readFileSync(`${process.cwd()}/main.js`, "utf8");

describe("milestone 5: packaging", () => {
  it("ships a valid community-plugin manifest", () => {
    expect(manifest.id).toBe("native-mindmap");
    expect(manifest.name.length).toBeGreaterThan(3);
    expect(manifest.description.length).toBeGreaterThan(10);
    expect(manifest.author.length).toBeGreaterThan(0);
    // Release blocker: the plugin must stay available on mobile.
    expect(manifest.isDesktopOnly).toBe(false);
    expect(manifest.minAppVersion).toBe("1.7.2");
  });

  it("keeps versions consistent across package, manifest, and versions.json", () => {
    expect(manifest.version).toBe(pkg.version);
    expect(versions[manifest.minAppVersion]).toBe(pkg.version);
  });

  it("builds the entry artifact from this source", () => {
    expect(pkg.main).toBe("main.js");
    expect(mainJs.length).toBeGreaterThan(10_000);
    // The bundle must not reach for module-private Obsidian internals or
    // Node APIs (mobile-safe). Skip the generated banner comment;
    // `require("obsidian")` itself is the standard CJS plugin import.
    const code = mainJs.replace(/^\/\*[\s\S]*?\*\//, "");
    expect(code).not.toContain("registerExtensions");
    expect(code).not.toContain("process.env");
  });
});

describe("milestone 5: CSS hardening", () => {
  it("scopes every selector beneath .native-mindmap", () => {
    // Depth-aware scan so rules inside @media blocks are included but
    // their container headers are not.
    const noComments = css.replace(/\/\*[\s\S]*?\*\//g, "");
    const selectors: string[] = [];
    let buf = "";
    for (const ch of noComments) {
      if (ch === "{") {
        const sel = buf.split("}").pop()!.trim();
        if (sel && !sel.startsWith("@")) {
          selectors.push(
            ...sel
              .split(",")
              .map((x) => x.trim())
              .filter(
                (x) =>
                  Boolean(x) &&
                  // @keyframes step selectors are legitimately global.
                  !/^(\d+%|from|to)$/.test(x),
              ),
          );
        }
        buf = "";
      } else if (ch === "}") {
        buf = "";
      } else {
        buf += ch;
      }
    }
    expect(selectors.length).toBeGreaterThan(40);
    const unscoped = selectors.filter(
      (s) => !s.startsWith(".native-mindmap") && !s.startsWith(".theme-dark .native-mindmap"),
    );
    expect(unscoped).toEqual([]);
  });

  it("defines a dark theme override block", () => {
    expect(css).toMatch(/\.theme-dark \.native-mindmap\s*\{/);
  });

  it("honors reduced motion for animated interactions", () => {
    expect(css).toMatch(/is-reduced-motion[^{]*\{[^}]*animation:\s*none/);
  });
});

describe("milestone 5: release documentation", () => {
  it("ships README usage, limitations, and a privacy statement", () => {
    const readme = readFileSync(`${process.cwd()}/README.md`, "utf8");
    expect(readme).toContain("Quick start");
    expect(readme).toContain("Known limitations");
    expect(readme).toMatch(/## Privacy[\s\S]*no network requests/i);
    expect(readme).toContain("only source of truth");
  });

  it("ships a changelog anchored to the released version", () => {
    const changelog = readFileSync(`${process.cwd()}/CHANGELOG.md`, "utf8");
    expect(changelog).toContain(`## ${pkg.version}`);
  });
});
