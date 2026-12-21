import { expect, it } from 'vitest';
import { estimateWordTimes } from '../src/panel/word-times.ts';

it('locates words without their punctuation, in order, within the spoken time', () => {
  const text = '“Well,” she said — it’s 42.';
  const words = estimateWordTimes(text, 1, 5);
  expect(words.map(({ from, to }) => text.slice(from, to))).toEqual(['Well', 'she', 'said', 'it’s', '42']);
  expect(words[0]!.time).toBe(1);
  const times = words.map((w) => w.time);
  expect(times).toEqual([...times].sort((a, b) => a - b));
  expect(times.at(-1)).toBeLessThan(5);
});

it('gives longer words more time', () => {
  const [, second, third] = estimateWordTimes('a extraordinarily b', 0, 10);
  expect(third!.time - second!.time).toBeGreaterThan(second!.time);
});
