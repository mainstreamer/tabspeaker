const WINDOW_S = 0.01;
const LOUD = 0.003; // RMS level above which a window counts as speech
// Kept around the speech, faded at the ends, so that quiet consonants survive.
const KEEP_BEFORE = 3; // windows
const KEEP_AFTER = 6;

export interface Trimmed {
  samples: Float32Array<ArrayBuffer>;
  /** Where the speech is in the result, in seconds. */
  speechStart: number;
  speechEnd: number;
}

/**
 * Cuts the silence Kokoro puts around every clip (about 0.3 s before and 0.5 s after), so that the
 * reader decides how long the pauses are.
 */
export function trimSilence(samples: Float32Array, rate: number): Trimmed {
  const size = Math.round(rate * WINDOW_S);
  const isLoud = (window: number) => {
    const part = samples.subarray(window * size, (window + 1) * size);
    return part.reduce((sum, x) => sum + x * x, 0) / size > LOUD ** 2;
  };
  const windows = Math.ceil(samples.length / size);
  let first = 0;
  while (first < windows && !isLoud(first)) first++;
  if (first === windows) {
    return { samples: samples.slice(), speechStart: 0, speechEnd: samples.length / rate }; // all quiet
  }
  let last = windows - 1;
  while (!isLoud(last)) last--;

  const from = Math.max(0, first - KEEP_BEFORE) * size;
  const to = Math.min(samples.length, (last + 1 + KEEP_AFTER) * size);
  const kept = samples.slice(from, to);
  fadeEnds(kept, size);
  return {
    samples: kept,
    speechStart: (first * size - from) / rate,
    speechEnd: (Math.min(samples.length, (last + 1) * size) - from) / rate,
  };
}

function fadeEnds(samples: Float32Array, length: number): void {
  const n = Math.min(length, samples.length >> 1);
  for (let i = 0; i < n; i++) {
    samples[i]! *= i / n;
    samples[samples.length - 1 - i]! *= i / n;
  }
}
