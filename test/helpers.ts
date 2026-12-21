import { vi } from 'vitest';
import type { Clip } from '../src/shared/engine-protocol.ts';

/** chrome.storage.local (and session) backed by a plain object. */
export function fakeStorage(data: Record<string, unknown> = {}) {
  return {
    data,
    get: vi.fn(async (keys: string | Record<string, unknown>) => {
      if (typeof keys === 'string') return keys in data ? { [keys]: data[keys] } : {};
      return Object.fromEntries(Object.entries(keys).map(([k, fallback]) => [k, data[k] ?? fallback]));
    }),
    set: vi.fn(async (values: Record<string, unknown>) => void Object.assign(data, values)),
    remove: vi.fn(async (key: string) => void delete data[key]),
    onChanged: { addListener: vi.fn() },
  };
}

export const clipOf = (duration: number, computeTime = duration / 3): Clip => ({
  samples: new Float32Array(1),
  rate: 24000,
  duration,
  speechStart: 0,
  speechEnd: duration,
  computeTime,
});

/** Lets everything that is ready to run, run. */
export const settle = () => new Promise((resolve) => setTimeout(resolve));
