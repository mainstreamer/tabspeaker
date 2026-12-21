import { describe, expect, it } from 'vitest';
import { chunkArticle, firstChunkOf, splitSentences, splitText } from '../src/panel/chunks.ts';

describe('splitSentences', () => {
  it('keeps abbreviations and lower-case continuations together', () => {
    expect(splitSentences('Dr. Smith left. He was late, e.g. by an hour. Fine.')).toEqual([
      'Dr. Smith left.',
      'He was late, e.g. by an hour.',
      'Fine.',
    ]);
  });
});

describe('splitText', () => {
  it('puts the first sentence alone and groups the rest', () => {
    expect(splitText('One is here. Two is here. Three is here.')).toEqual([
      'One is here.',
      'Two is here. Three is here.',
    ]);
  });

  it('never exceeds the limit and loses no text', () => {
    const clause = 'this clause goes on for a while without saying much';
    const text = `Start. ${Array(20).fill(clause).join(', ')}. ${'word '.repeat(200)}end. ${'x'.repeat(900)}`;
    const chunks = splitText(text);
    expect(Math.max(...chunks.map((c) => c.length))).toBeLessThanOrEqual(350);
    expect(chunks.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''));
  });

  it('cuts a long sentence at a clause break', () => {
    const half = 'word '.repeat(45).trim();
    expect(splitText(`${half}, ${half}.`)).toEqual([`${half},`, `${half}.`]);
  });
});

describe('chunkArticle', () => {
  const chunks = chunkArticle({
    title: '',
    url: '',
    segments: [
      { kind: 'heading', text: 'Title' },
      { kind: 'p', text: 'One. Two.' },
    ],
  });

  it('pauses longer after paragraphs than between sentences', () => {
    expect(chunks.map((c) => c.pause)).toEqual([0.75, 0.35, 0.6]);
  });

  it('finds the first chunk of a segment', () => {
    expect(firstChunkOf(chunks, 1)).toBe(1);
    expect(firstChunkOf(chunks, 2)).toBe(-1);
  });
});
