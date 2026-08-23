/**
 * Tree command algebra. Normative source: docs/specs/markdown-contract.md §6.
 * Commands reference nodes by ephemeralKey and are validated against the
 * parse revision they were issued for.
 */
import type { ListMarker } from "@/markdown/types";

export type DropZone = "before" | "child" | "after";

export type TreeCommand =
  | { type: "rename"; nodeKey: string; labelRaw: string }
  | {
      type: "insertSibling";
      nodeKey: string;
      position: "before" | "after";
      labelRaw: string;
    }
  | { type: "insertChild"; nodeKey: string; labelRaw: string }
  | { type: "delete"; nodeKey: string }
  | { type: "indent"; nodeKey: string }
  | { type: "outdent"; nodeKey: string }
  | { type: "move"; nodeKey: string; targetKey: string; zone: DropZone };

/** Marker + indentation unit copied for newly inserted lines. */
export interface InsertStyle {
  marker: ListMarker;
  indent: string;
}

/** Human-readable command label stored in history entries. */
export function describeCommand(command: TreeCommand): string {
  switch (command.type) {
    case "rename":
      return "Rename node";
    case "insertSibling":
      return "Insert sibling";
    case "insertChild":
      return "Insert child";
    case "delete":
      return "Delete node";
    case "indent":
      return "Indent node";
    case "outdent":
      return "Outdent node";
    case "move":
      return "Move node";
  }
}
