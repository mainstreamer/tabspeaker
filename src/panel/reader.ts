// Reads a list of chunks aloud: decides what is synthesized when, and what plays.
import type { Clip } from '../shared/engine-protocol.ts';
import { firstChunkOf, type Chunk } from './chunks.ts';
import { ClipCache } from './clip-cache.ts';
import type { Player } from './player.ts';

const AHEAD_S = 60; // seconds of audio to keep ready ahead of playback
const POLL_MS = 500;
// When the voice is computed slower than SLOW times real time, playback would run dry at every other
// chunk. Collecting this many seconds before (re)starting makes the waits fewer.
const SLOW = 1.15;
const SLOW_BUFFER_S = 6;
const RESTART_AFTER_S = 2; // "previous" within this time goes to the paragraph before

/**
 * - idle: nothing in progress; Play starts at the current chunk
 * - finished: read to the end; Play starts over
 */
export type ReaderState = 'idle' | 'playing' | 'paused' | 'finished';

export interface VoiceSettings {
  voice: string;
  speed: number;
}

export type Synthesize = (text: string, voice: VoiceSettings, signal: AbortSignal) => Promise<Clip>;

export interface ReaderEvents {
  onState(state: ReaderState): void;
  /** The current chunk changed: chosen by a jump (clip is null) or now being heard. */
  onChunk(index: number, clip: Clip | null): void;
  /** Playback is waiting for the voice, or no longer. */
  onWaiting(waiting: boolean): void;
  onAutoplayBlocked(): void;
  onError(error: unknown): void;
}

export class Reader {
  private chunks: Chunk[] = [];
  private current = -1;
  private _state: ReaderState = 'idle';
  /** Aborted when playback jumps or stops, so that older asynchronous work gives up. */
  private session = new AbortController();
  /** Measured seconds of speech computed per second. */
  private computeSpeed: number | null = null;
  private readonly clips: ClipCache;

  constructor(
    private readonly player: Player,
    private readonly synthesize: Synthesize,
    private voice: VoiceSettings,
    private readonly events: ReaderEvents,
  ) {
    this.clips = new ClipCache((index, signal) => this.synthesizeChunk(index, signal));
    player.events = {
      onClip: (index) => this.heard(index),
      onDone: () => this.halt('finished'),
    };
  }

  get state(): ReaderState {
    return this._state;
  }

  /** Seconds into the chunk being heard. */
  get position(): number {
    return this.player.position;
  }

  /** Replaces the text and stops reading. */
  setChunks(chunks: Chunk[]): void {
    this.stop();
    this.chunks = chunks;
  }

  playFrom(index: number): void {
    if (!this.chunks[index]) return;
    const session = this.startSession();
    this.current = index;
    this.clips.dropBefore(index - 1);
    this.clips.dropUnfinishedExcept(index);
    this.setState('playing');
    this.events.onChunk(index, null);
    void this.feed(index, session);
    void this.resumePlayer(session);
  }

  togglePlay(): void {
    switch (this._state) {
      case 'playing':
        this.player.pause();
        return this.setState('paused');
      case 'paused':
        this.setState('playing');
        return void this.resumePlayer(this.session.signal);
      case 'idle':
        return this.playFrom(Math.max(0, this.current));
      case 'finished':
        return this.playFrom(0);
    }
  }

  stop(): void {
    this.halt('idle');
    this.clips.clear();
    this.current = -1;
  }

  nextParagraph(): void {
    const chunk = this.chunks[this.current];
    if (chunk) this.playFrom(firstChunkOf(this.chunks, chunk.segment + 1));
  }

  /** Back to the start of this paragraph, or to the one before if it has only just begun. */
  previousParagraph(): void {
    const chunk = this.chunks[this.current];
    if (!chunk) return;
    const start = firstChunkOf(this.chunks, chunk.segment);
    const inProgress = this._state === 'playing' || this._state === 'paused';
    const wellInside = this.current > start || (inProgress && this.player.position > RESTART_AFTER_S);
    this.playFrom(wellInside || chunk.segment === 0 ? start : firstChunkOf(this.chunks, chunk.segment - 1));
  }

  setVoice(voice: VoiceSettings): void {
    this.voice = voice;
    this.discardClips();
  }

  /** The engine now runs somewhere else, so its speed has to be measured again. */
  engineChanged(): void {
    this.computeSpeed = null;
    this.discardClips();
  }

  /** The clips no longer fit the settings: restarts the current chunk if it's being read. */
  private discardClips(): void {
    this.clips.clear();
    if (this._state === 'playing') this.playFrom(this.current);
    else if (this._state === 'paused') this.halt('idle');
  }

  private startSession(): AbortSignal {
    this.session.abort();
    this.session = new AbortController();
    this.player.clear();
    return this.session.signal;
  }

  private halt(state: 'idle' | 'finished'): void {
    this.startSession();
    this.player.pause();
    this.events.onWaiting(false);
    this.setState(state);
  }

  private setState(state: ReaderState): void {
    this._state = state;
    this.events.onState(state);
  }

  private async resumePlayer(session: AbortSignal): Promise<void> {
    const allowed = await this.player.resume();
    if (session.aborted) return;
    if (this._state === 'paused') return this.player.pause(); // paused while we were waiting
    if (allowed) return;
    this.setState('paused');
    this.events.onAutoplayBlocked();
  }

  /**
   * Computes chunks from `index` on, one at a time, and queues them in the player until AHEAD_S
   * seconds are ready. While the player is dry (at the start, or because the voice couldn't keep
   * up), clips are held back until there is enough to play for a while.
   */
  private async feed(index: number, session: AbortSignal): Promise<void> {
    let held: { index: number; clip: Clip }[] = [];
    for (; index < this.chunks.length; index++) {
      while (this.player.ahead > AHEAD_S) {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        if (session.aborted) return;
      }
      if (this.player.dry) this.events.onWaiting(true);

      let clip: Clip;
      try {
        clip = await this.clips.get(index);
      } catch (error) {
        if (session.aborted) return;
        this.halt('idle');
        return this.events.onError(error);
      }
      if (session.aborted) return;

      held.push({ index, clip });
      const isLast = index === this.chunks.length - 1;
      if (this.player.dry && !isLast && !this.isEnoughToStart(held.map((h) => h.clip))) continue;
      for (const h of held) {
        this.player.add(h.index, h.clip, this.chunks[h.index]!.pause / this.voice.speed);
      }
      held = [];
      this.events.onWaiting(false);
    }
    this.player.finish();
  }

  private isEnoughToStart(clips: Clip[]): boolean {
    if (this.computeSpeed === null || this.computeSpeed >= SLOW) return true;
    return clips.reduce((sum, clip) => sum + clip.duration, 0) >= SLOW_BUFFER_S;
  }

  private async synthesizeChunk(index: number, signal: AbortSignal): Promise<Clip> {
    const clip = await this.synthesize(this.chunks[index]!.text, this.voice, signal);
    const speed = clip.duration / clip.computeTime;
    this.computeSpeed = this.computeSpeed === null ? speed : 0.7 * this.computeSpeed + 0.3 * speed;
    return clip;
  }

  private heard(index: number): void {
    this.current = index;
    this.events.onChunk(index, this.clips.peek(index));
    this.clips.dropBefore(index - 1);
  }
}
