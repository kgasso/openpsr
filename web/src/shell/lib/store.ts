// SPDX-License-Identifier: GPL-3.0-or-later
/**
 * The working image with undo/redo. No DOM here so it is unit-testable.
 *
 * Every change goes through `edit()`: it runs the change on a private copy,
 * lets the codec validate it (codecs throw on bad values), and only then keeps
 * the new bytes. A failed edit leaves the image untouched and returns the error.
 */
import { ScannerImage } from "@openpsr/core/psr500";

type Listener = () => void;

export interface EditOptions {
  /** Edits with the same key within `mergeMs` replace one undo step (typing in a text box). */
  merge?: string;
}

export interface LoadOptions {
  /** The bytes hold changes that are in no file (a restored session): stay dirty until `markSaved()`. */
  unsaved?: boolean;
}

const same = (a: Uint8Array, b: Uint8Array): boolean => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

export class ImageStore {
  private history: Uint8Array[] = [];
  private labels: string[] = [];
  private pos = -1;
  /** What `dirty` compares against; null when no saved copy of the loaded image exists. */
  private saved: Uint8Array | null = null;
  private listeners = new Set<Listener>();
  private lastMerge: { key: string; at: number } | null = null;
  private cache: { version: number; image: ScannerImage } | null = null;

  /** Bumped on every change; components key their memoized decodes on it. */
  version = 0;
  /** Bumped by `load()` only; views of the previous image start afresh when it changes. */
  loads = 0;
  label = "";

  constructor(
    private readonly maxHistory = 200,
    private readonly mergeMs = 1000,
    private readonly now: () => number = () => Date.now(),
  ) {}

  get loaded(): boolean {
    return this.pos >= 0;
  }
  get bytes(): Uint8Array | null {
    return this.pos >= 0 ? this.history[this.pos]! : null;
  }
  /** A decoded view of the current bytes. Treat it as read-only; use `edit()` to change things. */
  get image(): ScannerImage | null {
    const b = this.bytes;
    if (!b) return null;
    if (!this.cache || this.cache.version !== this.version) this.cache = { version: this.version, image: new ScannerImage(b) };
    return this.cache.image;
  }
  get dirty(): boolean {
    const b = this.bytes;
    return b !== null && (this.saved === null || !same(b, this.saved));
  }
  get canUndo(): boolean {
    return this.pos > 0;
  }
  get canRedo(): boolean {
    return this.pos >= 0 && this.pos < this.history.length - 1;
  }
  get undoLabel(): string | null {
    return this.canUndo ? this.labels[this.pos]! : null;
  }
  get redoLabel(): string | null {
    return this.canRedo ? this.labels[this.pos + 1]! : null;
  }

  subscribe(fn: Listener): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }
  private emit(): void {
    this.version++;
    this.listeners.forEach((l) => l());
  }

  /** Replace everything with `bytes`. Throws (ImageError) when it is not a recognized image. */
  load(bytes: Uint8Array, label: string, opts: LoadOptions = {}): void {
    const img = new ScannerImage(bytes); // validates
    this.history = [img.toBytes()];
    this.labels = ["Open"];
    this.pos = 0;
    this.saved = opts.unsaved ? null : img.toBytes();
    this.label = label;
    this.lastMerge = null;
    this.loads++;
    this.emit();
  }

  /** Call after the user saved the current bytes to a file. */
  markSaved(): void {
    const b = this.bytes;
    if (b) this.saved = Uint8Array.from(b);
    this.emit();
  }

  /** Apply a change. Returns an error message, or null when it was applied (or changed nothing). */
  edit(label: string, fn: (img: ScannerImage) => void, opts: EditOptions = {}): string | null {
    const cur = this.bytes;
    if (!cur) return "No image is loaded.";
    const draft = new ScannerImage(cur);
    try {
      fn(draft);
    } catch (e) {
      return (e as Error).message;
    }
    const next = draft.data;
    if (same(next, cur)) return null;
    const t = this.now();
    const canMerge =
      opts.merge !== undefined &&
      this.lastMerge !== null &&
      this.lastMerge.key === opts.merge &&
      t - this.lastMerge.at <= this.mergeMs &&
      this.pos === this.history.length - 1 &&
      this.pos > 0;
    if (canMerge) {
      this.history[this.pos] = Uint8Array.from(next);
    } else {
      this.history = this.history.slice(0, this.pos + 1);
      this.labels = this.labels.slice(0, this.pos + 1);
      this.history.push(Uint8Array.from(next));
      this.labels.push(label);
      if (this.history.length > this.maxHistory) {
        this.history.shift();
        this.labels.shift();
      }
      this.pos = this.history.length - 1;
    }
    this.lastMerge = opts.merge !== undefined ? { key: opts.merge, at: t } : null;
    this.emit();
    return null;
  }

  undo(): void {
    if (!this.canUndo) return;
    this.pos--;
    this.lastMerge = null;
    this.emit();
  }
  redo(): void {
    if (!this.canRedo) return;
    this.pos++;
    this.lastMerge = null;
    this.emit();
  }
}
