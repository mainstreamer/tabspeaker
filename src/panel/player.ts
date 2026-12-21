// Plays clips back to back with Web Audio. Every clip is scheduled ahead at an exact time on the
// audio clock, so the pauses between clips are the ones asked for, however busy the page is.
// Pausing stops the clock itself, which freezes everything scheduled.
import type { Clip } from '../shared/engine-protocol.ts';
import { wavUrl } from '../shared/wav.ts';

const LEAD_S = 0.05; // time to get the first clip ready
const AUTOPLAY_WAIT_MS = 1000;

export interface PlayerEvents {
  /** The clip with this index begins to be heard. */
  onClip(index: number): void;
  /** Everything has been played, after finish(). */
  onDone(): void;
}

/** What the reader needs from a player. */
export interface Player {
  events: PlayerEvents;
  /** Nothing left to play, pauses included. */
  readonly dry: boolean;
  /** Seconds of audio still to play. */
  readonly ahead: number;
  /** Seconds into the clip being heard; beyond its end during the pause after it. */
  readonly position: number;
  /** Queues a clip, followed by `pause` seconds of silence. */
  add(index: number, clip: Clip, pause: number): void;
  /** No more clips will be added. */
  finish(): void;
  clear(): void;
  /** Starts or continues playing. Resolves to false if the browser wants a click first. */
  resume(): Promise<boolean>;
  pause(): void;
}

interface Scheduled {
  index: number;
  start: number;
  source: AudioBufferSourceNode;
}

export class WebAudioPlayer implements Player {
  events: PlayerEvents = { onClip() {}, onDone() {} };

  private readonly context = new AudioContext({ latencyHint: 'playback' });
  private readonly mediaKeys = new MediaKeyHolder();
  private scheduled: Scheduled[] = [];
  private current: Scheduled | null = null; // stays set during the pause after the clip
  private nextStart = 0;
  private finishing = false;

  get dry(): boolean {
    return this.nextStart <= this.context.currentTime;
  }

  get ahead(): number {
    return Math.max(0, this.nextStart - this.context.currentTime);
  }

  get position(): number {
    this.updateCurrent();
    if (!this.current) return 0;
    return this.context.currentTime - this.context.outputLatency - this.current.start;
  }

  add(index: number, { samples, rate }: Clip, pause: number): void {
    const buffer = this.context.createBuffer(1, samples.length, rate);
    buffer.copyToChannel(samples, 0);
    const source = this.context.createBufferSource();
    source.buffer = buffer;
    source.connect(this.context.destination);

    const clip = { index, start: Math.max(this.nextStart, this.context.currentTime + LEAD_S), source };
    this.nextStart = clip.start + buffer.duration + pause;
    this.scheduled.push(clip);
    source.onended = () => this.ended(clip);
    source.start(clip.start);
  }

  finish(): void {
    this.finishing = true;
    if (!this.scheduled.length) this.events.onDone();
  }

  clear(): void {
    for (const { source } of this.scheduled) {
      source.onended = null;
      source.stop();
      source.disconnect();
    }
    this.scheduled = [];
    this.current = null;
    this.nextStart = 0;
    this.finishing = false;
  }

  async resume(): Promise<boolean> {
    // Asked even if the state is 'running': it still says so while a pause is taking effect.
    await Promise.race([this.context.resume(), new Promise((r) => setTimeout(r, AUTOPLAY_WAIT_MS))]);
    if (this.context.state !== 'running') return false;
    this.mediaKeys.hold();
    return true;
  }

  pause(): void {
    this.mediaKeys.release();
    void this.context.suspend();
  }

  private ended(clip: Scheduled): void {
    this.updateCurrent(); // nobody may have asked for the position, e.g. while the panel isn't drawn
    this.scheduled = this.scheduled.filter((other) => other !== clip);
    if (this.finishing && !this.scheduled.length) this.events.onDone();
  }

  private updateCurrent(): void {
    const now = this.context.currentTime;
    const heard = this.scheduled.findLast((clip) => clip.start <= now);
    if (!heard || heard === this.current) return;
    this.current = heard;
    this.events.onClip(heard.index);
  }
}

/**
 * Chrome gives the keyboard's media keys only to pages with a playing media element, and Web Audio
 * isn't one: a silent looping clip stands in for it.
 */
class MediaKeyHolder {
  private silence: HTMLAudioElement | null = null;

  hold(): void {
    if (!this.silence) {
      const rate = 8000;
      this.silence = new Audio(wavUrl(new Float32Array(rate * 10), rate));
      this.silence.loop = true;
    }
    this.silence.play().catch(() => {}); // without it only the media keys are missing
  }

  release(): void {
    this.silence?.pause();
  }
}
