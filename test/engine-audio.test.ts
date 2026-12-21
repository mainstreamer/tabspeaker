import { describe, expect, it } from 'vitest';
import { compareWithReference, fingerprint } from '../src/engine/gpu-check.ts';
import { trimSilence } from '../src/engine/trim-silence.ts';

const RATE = 24000;
const tone = (seconds: number, volume = 0.1) =>
  Float32Array.from({ length: seconds * RATE }, (_, i) => volume * Math.sin(i / 10) * Math.sin(i / 3000));

describe('trimSilence', () => {
  it('cuts the silence around the speech, keeping a little', () => {
    const speech = Float32Array.from({ length: RATE }, (_, i) => 0.1 * Math.sin(i / 10));
    const padded = new Float32Array(RATE * 2);
    padded.set(speech, RATE * 0.4);
    const { samples, speechStart, speechEnd } = trimSilence(padded, RATE);
    expect(samples.length / RATE).toBeCloseTo(1.09, 2); // 30 ms before, 60 ms after
    expect(speechStart).toBeCloseTo(0.03, 2);
    expect(speechEnd).toBeCloseTo(1.03, 2);
    expect(samples[0]).toBe(0);
  });

  it('leaves a silent clip alone', () => {
    expect(trimSilence(new Float32Array(1000), RATE).samples.length).toBe(1000);
  });
});

describe('GPU check', () => {
  const good = tone(3);
  const reference = fingerprint(good, RATE);

  it('accepts the same audio with tiny errors', () => {
    const almost = good.map((x, i) => x + 1e-5 * Math.sin(i));
    expect(compareWithReference(almost, RATE, reference).ok).toBe(true);
  });

  it.each([
    ['noise', good.map((_, i) => 0.1 * Math.sin(i * i))],
    ['the wrong volume', good.map((x) => x * 1000)],
    ['silence', new Float32Array(good.length)],
    ['invalid numbers', good.map((x, i) => (i === 5 ? NaN : x))],
    ['the wrong length', tone(1)],
  ])('rejects %s', (_, samples) => {
    expect(compareWithReference(samples, RATE, reference).ok).toBe(false);
  });
});
