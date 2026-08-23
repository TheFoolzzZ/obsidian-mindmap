/**
 * Transaction-based history. Normative source: markdown-contract §7.
 * Undo applies the exact inverse source transaction; redo applies the
 * original transaction only when the current source hash equals the
 * precondition hash.
 */
import type { SourceRange, SourceTransaction, TransactionResult } from "@/markdown/types";
import { describeCommand, type TreeCommand } from "./commands";

export interface HistoryEntry {
  /** Human-readable command label for UI (e.g. "Undo Rename node"). */
  label: string;
  selectionKey?: string;
  before: string;
  after: string;
  changedRangesBefore: SourceRange[];
  changedRangesAfter: SourceRange[];
}

export interface HistorySnapshot {
  source: string;
  selectionKey?: string;
}

export class HistoryStack {
  private undoStack: HistoryEntry[] = [];
  private redoStack: { entry: HistoryEntry; forward: SourceTransaction }[] = [];

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  /** Records an accepted transaction; clears redo (§7). */
  push(command: TreeCommand, result: TransactionResult, previousSource: string): void {
    this.undoStack.push({
      label: describeCommand(command),
      selectionKey: result.selectionKey,
      before: previousSource,
      after: result.source,
      changedRangesBefore: result.changedRangesBefore,
      changedRangesAfter: result.changedRangesAfter,
    });
    this.redoStack = [];
  }

  /**
   * Undo: requires the current source to hash-match the entry's `after`.
   * Returns the exact prior source or undefined when history does not apply.
   */
  undo(currentSource: string): HistorySnapshot | undefined {
    const entry = this.undoStack[this.undoStack.length - 1];
    if (!entry || entry.after !== currentSource) return undefined;
    this.undoStack.pop();
    this.redoStack.push({
      entry,
      forward: {
        edits: [],
        preconditionHash: entry.before,
        before: entry.before,
        after: entry.after,
      },
    });
    return { source: entry.before, selectionKey: entry.selectionKey };
  }

  /** Redo: only when the current source equals the entry's precondition. */
  redo(currentSource: string): HistorySnapshot | undefined {
    const item = this.redoStack[this.redoStack.length - 1];
    if (!item || item.entry.before !== currentSource) return undefined;
    this.redoStack.pop();
    this.undoStack.push(item.entry);
    return { source: item.entry.after, selectionKey: item.entry.selectionKey };
  }

  /**
   * External change (§7): starts a new revision. Clear redo; preserve undo
   * only when the top entry's exact source precondition still matches (the
   * external content is byte-identical to our last result), otherwise clear
   * both stacks.
   */
  externalRevision(newSource: string): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (!top || top.after !== newSource) {
      this.undoStack = [];
    }
    this.redoStack = [];
  }

  reset(): void {
    this.undoStack = [];
    this.redoStack = [];
  }
}
