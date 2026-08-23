/**
 * User preferences. Normative source: design spec §5 (content ownership) —
 * global plugin data owns only user preferences; no tree content may live
 * in data.json.
 */

export type MindmapMode = "outline" | "mindmap";

export interface MindmapSettings {
  /** View mode used when a mind map is opened without a stored mode. */
  defaultMode: MindmapMode;
  /** Honors and forces reduced-motion presentation (UI spec §10). */
  reducedMotion: boolean;
}

export const DEFAULT_SETTINGS: MindmapSettings = {
  defaultMode: "outline",
  reducedMotion: false,
};
