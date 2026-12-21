// Splits an article into chunks: the texts sent to the voice engine one by one.
import type { Article, SegmentKind } from '../shared/article.ts';

export interface Chunk {
  /** Index of the segment (paragraph) it belongs to. */
  segment: number;
  text: string;
  /** Silence after it at normal speed, in seconds. */
  pause: number;
}

// Characters per chunk. Chunks hold whole sentences: Kokoro gives each request its own intonation,
// so a sentence cut in two is pronounced as two. Kokoro silently drops phonemes past 510 tokens
// (about 400 characters of English), so only a sentence longer than this is split, at a clause break.
const MAX_CHARS = 350;
const MIN_PART = 30; // don't cut off less than this

// Pauses in seconds. The engine cuts the silence around each clip, so these are all there is.
const PAUSE_AFTER_SEGMENT: Record<SegmentKind, number> = {
  heading: 0.75,
  p: 0.6,
  quote: 0.6,
  li: 0.45,
  note: 0.65,
  caption: 0.65,
};
const PAUSE_AFTER_SENTENCE = 0.35; // like Kokoro's own between sentences
const PAUSE_AFTER_CLAUSE = 0.12; // where a sentence too long for one chunk was cut

const SENTENCE_END = /[.!?…]["'”’)\]]*$/;
// Words after which the segmenter's "sentence end" is usually not one: "Dr. Smith", "e.g. this".
const ABBREVIATION =
  /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|vs|etc|e\.g|i\.e|cf|approx|No|Fig|Vol|Inc|Ltd|Co|Corp|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|[A-Z])\.$/;

const segmenter = new Intl.Segmenter('en', { granularity: 'sentence' });

export function chunkArticle({ segments }: Article): Chunk[] {
  return segments.flatMap(({ kind, text }, segment) => {
    const parts = splitText(text);
    return parts.map((part, i) => ({
      segment,
      text: part,
      pause: i === parts.length - 1 ? PAUSE_AFTER_SEGMENT[kind] : pauseInside(part),
    }));
  });
}

function pauseInside(text: string): number {
  return SENTENCE_END.test(text) ? PAUSE_AFTER_SENTENCE : PAUSE_AFTER_CLAUSE;
}

/**
 * A paragraph's chunks: its first sentence alone, so that its audio starts sooner, then whole
 * sentences grouped up to MAX_CHARS.
 */
export function splitText(text: string): string[] {
  const [first, ...rest] = splitSentences(text).flatMap(splitLongSentence);
  if (first === undefined) return [];
  const chunks = [first];
  let group = '';
  for (const sentence of rest) {
    if (group && group.length + 1 + sentence.length > MAX_CHARS) {
      chunks.push(group);
      group = '';
    }
    group = group ? `${group} ${sentence}` : sentence;
  }
  if (group) chunks.push(group);
  return chunks;
}

export function splitSentences(text: string): string[] {
  const sentences: string[] = [];
  for (const { segment } of segmenter.segment(text)) {
    const part = segment.trim();
    if (!part) continue;
    const previous = sentences.at(-1);
    // Glue back false breaks: after an abbreviation, or when the next part starts in lower case.
    if (previous !== undefined && (ABBREVIATION.test(previous) || /^[a-z]/.test(part))) {
      sentences[sentences.length - 1] = `${previous} ${part}`;
    } else {
      sentences.push(part);
    }
  }
  return sentences;
}

/** Cuts a sentence that is too long for one chunk into parts of similar length. */
function splitLongSentence(sentence: string): string[] {
  if (sentence.length <= MAX_CHARS) return [sentence];
  const parts = Math.ceil(sentence.length / MAX_CHARS);
  const target = Math.round(sentence.length / parts);
  const cut = clauseBreakNear(sentence, target) ?? spaceBefore(sentence, target + 40) ?? MAX_CHARS;
  return [sentence.slice(0, cut).trim(), ...splitLongSentence(sentence.slice(cut).trim())];
}

/** Position after the clause break (, ; : — –) nearest to `target`. */
function clauseBreakNear(sentence: string, target: number): number | null {
  let best: number | null = null;
  for (const match of sentence.matchAll(/[,;:]\s|\s[—–]\s/g)) {
    const cut = match.index + match[0].length;
    if (cut > MAX_CHARS || cut < MIN_PART || sentence.length - cut < MIN_PART) continue;
    if (best === null || Math.abs(cut - target) < Math.abs(best - target)) best = cut;
  }
  return best;
}

function spaceBefore(sentence: string, position: number): number | null {
  const at = sentence.lastIndexOf(' ', Math.min(MAX_CHARS, position));
  return at > 0 ? at : null;
}

/** Index of the first chunk of a segment. Every segment has at least one chunk. */
export function firstChunkOf(chunks: Chunk[], segment: number): number {
  return chunks.findIndex((chunk) => chunk.segment === segment);
}
