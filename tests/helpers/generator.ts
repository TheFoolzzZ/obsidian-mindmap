/**
 * Seeded generators for property tests. Deliberately dependency-free and
 * separate from test files so suites can import it without side effects.
 */

export class Rng {
  private a: number;
  private b: number;
  private c: number;
  private d: number;

  constructor(seed: number) {
    this.a = seed || 1;
    this.b = 0x9e3779b9;
    this.c = 0x243f6a88;
    this.d = 0xb7e15162;
    for (let i = 0; i < 12; i++) this.next();
  }

  next(): number {
    const t = this.a ^ (this.a << 11);
    this.a = this.b;
    this.b = this.c;
    this.c = this.d;
    this.d = (this.d ^ (this.d >>> 19) ^ t ^ (t >>> 8)) >>> 0;
    return this.d;
  }

  int(maxExclusive: number): number {
    return this.next() % maxExclusive;
  }

  pick<T>(items: T[]): T {
    return items[this.int(items.length)];
  }

  chance(numerator: number, denominator: number): boolean {
    return this.next() % denominator < numerator;
  }
}

export const LABELS = [
  "Alpha", "Beta notes", "Gamma [[Wiki link]]", "Δelta", "café naïve",
  "E5 完全中文节点", "🚀 rocket", "👨‍👩‍👧‍👦 family", "é combined", "plain",
  "with ![[image.png|320]]", "with ![[shot.png|320x240]]", "[[Note|alias]]",
  "[[Deep#heading|head]]", "[[Note^block]]", "trailing spaces", "x", "y2",
];

export interface GenNode {
  label: string;
  body?: string;
  children: GenNode[];
}

export function generateTree(rng: Rng, targetNodes: number, maxDepth: number): GenNode {
  const root: GenNode = { label: "Root topic", children: [] };
  let count = 1;
  const grow = (node: GenNode, depth: number) => {
    if (depth >= maxDepth || count >= targetNodes) return;
    const childCount = 1 + rng.int(depth === 0 ? 5 : 3);
    for (let i = 0; i < childCount && count < targetNodes; i++) {
      const child: GenNode = { label: rng.pick(LABELS), children: [] };
      if (rng.chance(1, 8)) child.body = "Supporting body text.";
      count++;
      node.children.push(child);
      grow(child, depth + 1);
    }
  };
  grow(root, 0);
  return root;
}

export function serializeTree(
  root: GenNode,
  options: { eol: "\n" | "\r\n"; unit: 2 | 4 },
): string {
  const eol = options.eol;
  // Marker per depth level: siblings share one marker (CommonMark rule).
  const markersByDepth = ["-", "*", "+"];
  const lines: string[] = [];
  const emit = (node: GenNode, depth: number) => {
    const indent = " ".repeat(depth * options.unit);
    const marker = markersByDepth[depth % markersByDepth.length];
    lines.push(`${indent}${marker} ${node.label}`);
    if (node.body) lines.push(indent + " ".repeat(options.unit) + node.body);
    node.children.forEach((c) => emit(c, depth + 1));
  };
  root.children.forEach((c) => emit(c, 0));
  return `# ${root.label}${eol}${eol}${lines.join(eol)}${eol}`;
}
