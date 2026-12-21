import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Clip } from '../src/shared/engine-protocol.ts';
import type { Chunk } from '../src/panel/chunks.ts';
import type { Player, PlayerEvents } from '../src/panel/player.ts';
import { Reader, type Synthesize } from '../src/panel/reader.ts';
import { clipOf, settle } from './helpers.ts';

/** Plays nothing by itself: the test says what is heard. */
class FakePlayer implements Player {
  events: PlayerEvents = { onClip() {}, onDone() {} };
  queued: { index: number; pause: number }[] = [];
  ahead = 0;
  position = 0;
  finished = false;
  running = false;
  allowed = true;
  get dry() {
    return this.ahead === 0;
  }
  add(index: number, clip: Clip, pause: number) {
    this.queued.push({ index, pause });
    this.ahead += clip.duration + pause;
  }
  finish() {
    this.finished = true;
  }
  clear() {
    this.queued = [];
    this.ahead = 0;
    this.finished = false;
  }
  async resume() {
    this.running = this.allowed;
    return this.allowed;
  }
  pause() {
    this.running = false;
  }
  get indexes() {
    return this.queued.map((q) => q.index);
  }
}

// Three paragraphs, the second with two chunks.
const CHUNKS: Chunk[] = [
  { segment: 0, text: 'a', pause: 0.5 },
  { segment: 1, text: 'b', pause: 0.5 },
  { segment: 1, text: 'c', pause: 0.5 },
  { segment: 2, text: 'd', pause: 0.5 },
];

const events = {
  onState: vi.fn(),
  onChunk: vi.fn(),
  onWaiting: vi.fn(),
  onAutoplayBlocked: vi.fn(),
  onError: vi.fn(),
};

let player: FakePlayer;
let clip: () => Clip;
let synthesize: ReturnType<typeof vi.fn<Synthesize>>;
let reader: Reader;

beforeEach(() => {
  Object.values(events).forEach((e) => e.mockReset());
  player = new FakePlayer();
  clip = () => clipOf(3);
  synthesize = vi.fn<Synthesize>(async () => clip());
  reader = new Reader(player, synthesize, { voice: 'v', speed: 1 }, events);
  reader.setChunks(CHUNKS);
});

describe('reading', () => {
  it('queues all chunks in order, then finishes', async () => {
    reader.playFrom(0);
    await settle();
    expect(player.indexes).toEqual([0, 1, 2, 3]);
    expect(player.finished).toBe(true);
    player.events.onDone();
    expect(reader.state).toBe('finished');
  });

  it('shortens the pauses when speaking faster', async () => {
    reader.setVoice({ voice: 'v', speed: 2 });
    reader.playFrom(3);
    await settle();
    expect(player.queued).toEqual([{ index: 3, pause: 0.25 }]);
  });

  it('stops computing when enough is ready', async () => {
    clip = () => clipOf(40);
    reader.playFrom(0);
    await settle();
    expect(player.indexes).toEqual([0, 1]); // 80 s, more than the 60 s wanted
    reader.stop();
  });

  it('collects a few seconds first when the voice is slower than real time', async () => {
    clip = () => clipOf(3, 6);
    let computedAtStart = 0;
    vi.spyOn(player, 'add').mockImplementationOnce(() => (computedAtStart = synthesize.mock.calls.length));
    reader.playFrom(0);
    await settle();
    expect(computedAtStart).toBe(2); // 6 s
  });

  it('reports an error and can be started again', async () => {
    synthesize.mockRejectedValueOnce(new Error('boom'));
    reader.playFrom(1);
    await settle();
    expect(events.onError).toHaveBeenCalledOnce();
    expect(reader.state).toBe('idle');
    reader.togglePlay();
    await settle();
    expect(player.indexes).toEqual([1, 2, 3]);
  });
});

describe('controls', () => {
  it('pauses and continues', async () => {
    reader.playFrom(0);
    await settle();
    reader.togglePlay();
    expect([reader.state, player.running]).toEqual(['paused', false]);
    reader.togglePlay();
    await settle();
    expect([reader.state, player.running]).toEqual(['playing', true]);
    expect(player.indexes).toEqual([0, 1, 2, 3]); // nothing was queued twice
  });

  it('stays paused if paused while playback was starting', async () => {
    reader.playFrom(0);
    reader.togglePlay();
    await settle();
    expect([reader.state, player.running]).toEqual(['paused', false]);
  });

  it('pauses when the browser blocks autoplay', async () => {
    player.allowed = false;
    reader.playFrom(0);
    await settle();
    expect(reader.state).toBe('paused');
    expect(events.onAutoplayBlocked).toHaveBeenCalledOnce();
  });

  it('starts over after the end, but not after a voice change at the last chunk', async () => {
    reader.playFrom(3);
    await settle();
    player.events.onClip(3);
    reader.togglePlay();
    reader.setVoice({ voice: 'w', speed: 1 });
    expect(reader.state).toBe('idle');
    reader.togglePlay();
    await settle();
    expect(player.indexes).toEqual([3]);
    player.events.onDone();
    reader.togglePlay();
    await settle();
    expect(player.indexes).toEqual([0, 1, 2, 3]);
  });

  it('jumps between paragraphs', async () => {
    const heardFrom = async (action: () => void) => {
      action();
      await settle();
      return player.indexes[0];
    };
    expect(await heardFrom(() => reader.playFrom(2))).toBe(2);
    expect(await heardFrom(() => reader.previousParagraph())).toBe(1); // start of this one
    expect(await heardFrom(() => reader.previousParagraph())).toBe(0); // just begun: the one before
    expect(await heardFrom(() => reader.nextParagraph())).toBe(1);
    expect(await heardFrom(() => reader.nextParagraph())).toBe(3);
    expect(await heardFrom(() => reader.nextParagraph())).toBe(3); // there is no next one
    player.position = 5;
    expect(await heardFrom(() => reader.previousParagraph())).toBe(3); // well inside: start again
  });

  it('gives up on what it was computing after a jump', async () => {
    const signals: AbortSignal[] = [];
    let release = () => {};
    synthesize.mockImplementation((_text, _voice, signal) => {
      signals.push(signal);
      return new Promise((resolve) => (release = () => resolve(clip())));
    });
    reader.playFrom(0);
    reader.playFrom(3);
    expect(signals.map((s) => s.aborted)).toEqual([true, false]);
    release();
    await settle();
    expect(player.indexes).toEqual([3]);
  });
});
