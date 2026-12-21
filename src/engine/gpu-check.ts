// Self-test for GPUs. Some compute wrong audio without reporting an error, so the engine speaks one
// known sentence and compares its spectrum with what the CPU produces (gpu-reference.json, made by
// scripts/make-reference.mjs). The sentence is about 7 s long: some faults only appear in long ones.
import { fft } from './fft.ts';

export const CHECK = {
  text: 'Each sentence you hear was generated separately, so the timing log shows exactly how long every line took.',
  voice: 'af_heart',
  speed: 1,
} as const;

const FRAME = 2048; // samples (85 ms)
const BANDS = 20; // log-spaced between:
const LOWEST_HZ = 80;
const HIGHEST_HZ = 12000;
const SILENCE_DB = 50; // this far below the loudest band counts as silence
const MAX_DIFFERENCE_DB = 1.2; // correct GPUs measured up to 0.2, faulty ones from 3.3

/** Loudness per time frame and frequency band, in whole dB. Not normalized: wrong volume shows too. */
export function fingerprint(samples: Float32Array, rate: number): number[] {
  const binOfEdge = (edge: number) =>
    Math.round((LOWEST_HZ * (HIGHEST_HZ / LOWEST_HZ) ** (edge / BANDS) * FRAME) / rate);
  const levels: number[] = [];
  for (let at = 0; at + FRAME <= samples.length; at += FRAME) {
    const power = powerSpectrum(samples.subarray(at, at + FRAME));
    for (let band = 0; band < BANDS; band++) {
      const from = binOfEdge(band);
      const to = Math.max(from + 1, binOfEdge(band + 1));
      const energy = power.subarray(from, to).reduce((a, b) => a + b, 0);
      levels.push(Math.round(10 * Math.log10(energy + 1e-9)));
    }
  }
  return levels;
}

function powerSpectrum(frame: Float32Array): Float64Array {
  const n = frame.length;
  const re = Float64Array.from(frame, (x, i) => x * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n)));
  const im = new Float64Array(n);
  fft(re, im);
  return re.map((x, i) => x * x + im[i]! * im[i]!);
}

export interface CheckResult {
  ok: boolean;
  /** Mean difference from the reference in dB; Infinity if the audio is unusable. */
  difference: number;
}

export function compareWithReference(samples: Float32Array, rate: number, reference: number[]): CheckResult {
  const unusable = { ok: false, difference: Infinity };
  if (!samples.every(Number.isFinite)) return unusable;
  const levels = fingerprint(samples, rate);
  if (Math.abs(levels.length - reference.length) > 2 * BANDS) return unusable;

  const floor = Math.max(...reference) - SILENCE_DB;
  const count = Math.min(levels.length, reference.length);
  let sum = 0;
  for (let i = 0; i < count; i++) {
    sum += Math.abs(Math.max(floor, levels[i]!) - Math.max(floor, reference[i]!));
  }
  const difference = sum / count;
  return { ok: difference <= MAX_DIFFERENCE_DB, difference };
}
