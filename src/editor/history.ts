/**
 * Undo/redo as a command stack of document snapshots. Every edit is one
 * command (label + before + after), so undo restores exactly the earlier
 * document and redo exactly the later one. A new command clears the redo
 * branch; the stack keeps the most recent LIMIT commands. Consecutive edits
 * with the same `merge` key (a drag, a slider) collapse into one command.
 */
import { cloneDoc, type EditorDoc } from './doc';

export interface Command { label: string; before: EditorDoc; after: EditorDoc; merge?: string }

export class History {
  static LIMIT = 200;
  private undoStack: Command[] = [];
  private redoStack: Command[] = [];
  private _doc: EditorDoc;
  /** Bumped on every change (views redraw / analysis reruns when it moves). */
  serial = 0;

  constructor(doc: EditorDoc) {
    this._doc = cloneDoc(doc);
  }

  get doc(): EditorDoc { return this._doc; }
  get canUndo(): boolean { return this.undoStack.length > 0; }
  get canRedo(): boolean { return this.redoStack.length > 0; }
  get undoLabel(): string { return this.undoStack[this.undoStack.length - 1]?.label ?? ''; }
  get redoLabel(): string { return this.redoStack[this.redoStack.length - 1]?.label ?? ''; }
  get depth(): number { return this.undoStack.length; }

  /** Apply an edit: `fn` mutates a copy of the document. Returns false if nothing changed. */
  apply(label: string, fn: (d: EditorDoc) => void, merge?: string): boolean {
    const before = this._doc;
    const after = cloneDoc(before);
    fn(after);
    if (JSON.stringify(after) === JSON.stringify(before)) return false;
    const top = this.undoStack[this.undoStack.length - 1];
    if (merge && top && top.merge === merge && !this.redoStack.length) {
      top.after = after;
    } else {
      this.undoStack.push({ label, before, after, merge });
      if (this.undoStack.length > History.LIMIT) this.undoStack.shift();
    }
    this.redoStack = [];
    this._doc = after;
    this.serial++;
    return true;
  }

  /** End a merge run (the next edit with the same key starts a new command). */
  seal(): void {
    const top = this.undoStack[this.undoStack.length - 1];
    if (top) top.merge = undefined;
  }

  undo(): boolean {
    const c = this.undoStack.pop();
    if (!c) return false;
    this.redoStack.push(c);
    this._doc = c.before;
    this.serial++;
    return true;
  }

  redo(): boolean {
    const c = this.redoStack.pop();
    if (!c) return false;
    this.undoStack.push(c);
    this._doc = c.after;
    this.serial++;
    return true;
  }

  /** Replace the document without history (load, new). */
  reset(doc: EditorDoc): void {
    this._doc = cloneDoc(doc);
    this.undoStack = [];
    this.redoStack = [];
    this.serial++;
  }
}
