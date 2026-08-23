/**
 * Explicit source sessions (design spec §6.1): a WeakMap<leaf, file path>
 * that records the user's deliberate choice to edit Markdown source in a
 * specific leaf. While the bypass is active, automatic routing must not
 * pull that leaf back into the visual view.
 */

export class SourceSessions {
  private sessions = new WeakMap<object, string>();

  /** Records leaf → file path. Replaces any previous session for the leaf. */
  record(leaf: object, filePath: string): void {
    this.sessions.set(leaf, filePath);
  }

  /** True while the leaf is in an explicit source session for this file. */
  isBypassed(leaf: object, filePath: string): boolean {
    return this.sessions.get(leaf) === filePath;
  }

  /** Clears a leaf's session (Return to visual view, or leaf reuse). */
  clear(leaf: object): void {
    this.sessions.delete(leaf);
  }

  /** Drops every session (plugin unload). */
  reset(): void {
    this.sessions = new WeakMap();
  }
}
