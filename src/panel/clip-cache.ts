import type { Clip } from '../shared/engine-protocol.ts';

interface Entry {
  controller: AbortController;
  promise: Promise<Clip>;
  clip: Clip | null;
}

/** The clips around the current position, by chunk index. All are for the same voice and speed. */
export class ClipCache {
  private readonly entries = new Map<number, Entry>();

  constructor(private readonly synthesize: (index: number, signal: AbortSignal) => Promise<Clip>) {}

  get(index: number): Promise<Clip> {
    const existing = this.entries.get(index);
    if (existing) return existing.promise;

    const controller = new AbortController();
    const entry: Entry = { controller, promise: this.synthesize(index, controller.signal), clip: null };
    this.entries.set(index, entry);
    entry.promise.then(
      (clip) => {
        entry.clip = clip;
      },
      () => {
        if (this.entries.get(index) === entry) this.entries.delete(index); // allow a retry
      },
    );
    return entry.promise;
  }

  /** The clip if it is ready. */
  peek(index: number): Clip | null {
    return this.entries.get(index)?.clip ?? null;
  }

  dropBefore(index: number): void {
    this.dropWhere((i) => i < index);
  }

  /** Gives up on everything still being computed, except this chunk. */
  dropUnfinishedExcept(index: number): void {
    this.dropWhere((i, entry) => !entry.clip && i !== index);
  }

  clear(): void {
    this.dropWhere(() => true);
  }

  private dropWhere(condition: (index: number, entry: Entry) => boolean): void {
    for (const [index, entry] of this.entries) {
      if (!condition(index, entry)) continue;
      this.entries.delete(index);
      entry.controller.abort();
    }
  }
}
