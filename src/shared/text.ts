/** String helpers shared by the pure Markdown engine. No DOM, no Obsidian. */

export type Eol = "\n" | "\r\n";

/** Detects the document EOL from the first newline, per markdown-contract §3. */
export function detectEol(source: string): Eol {
  const index = source.indexOf("\n");
  if (index > 0 && source[index - 1] === "\r") return "\r\n";
  return "\n";
}

/** FNV-1a over UTF-16 code units: cheap, stable, collision-tolerant keys. */
export function fnv1a(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

/** Offset of the start of the physical line containing `offset`. */
export function lineStart(source: string, offset: number): number {
  let i = offset;
  while (i > 0 && source[i - 1] !== "\n") i--;
  return i;
}

/** Offset of the end of the physical line containing `offset` (before EOL). */
export function lineEnd(source: string, offset: number): number {
  let i = source.indexOf("\n", offset);
  if (i === -1) return source.length;
  if (i > offset && source[i - 1] === "\r") i -= 1;
  return i;
}

/** Length of the EOL sequence at `offset` ("\\r\\n" or "\\n"), 0 if none. */
export function eolAt(source: string, offset: number): 0 | 1 | 2 {
  if (source[offset] === "\r" && source[offset + 1] === "\n") return 2;
  if (source[offset] === "\n") return 1;
  return 0;
}

/** Splits source into lines without their EOLs; EOLs remain detectable via detectEol. */
export function splitLogicalLines(source: string): string[] {
  return source.split(/\r?\n/);
}

/** Counts leading spaces/tabs of a physical line slice. */
export function leadingSpaces(line: string): number {
  let i = 0;
  while (i < line.length && (line[i] === " " || line[i] === "\t")) i++;
  return i;
}
