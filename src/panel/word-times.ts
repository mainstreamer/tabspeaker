export interface TimedWord {
  /** Position in the text. */
  from: number;
  to: number;
  /** Seconds into the clip. */
  time: number;
}

// How long things take to say, in letters.
const PER_WORD = 1.2;
const PER_DIGIT = 2.5;
const SENTENCE_PAUSE = 6;
const CLAUSE_PAUSE = 3;

/**
 * Estimates when each word is spoken: kokoro-js doesn't report it, so the spoken time is spread over
 * the words by their length, with extra for the pauses after punctuation. Close enough to follow.
 */
export function estimateWordTimes(text: string, start: number, end: number): TimedWord[] {
  const tokens = [...text.matchAll(/\S+/g)];
  const weights = tokens.map(([token]) => weightOf(token));
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  const duration = Math.max(0, end - start);

  const words: TimedWord[] = [];
  let before = 0;
  tokens.forEach((match, i) => {
    const word = match[0].match(/[\p{L}\p{N}](?:.*[\p{L}\p{N}])?/u); // without punctuation around it
    if (word) {
      const from = match.index + word.index!;
      words.push({ from, to: from + word[0].length, time: start + (duration * before) / total });
    }
    before += weights[i]!;
  });
  return words;
}

function weightOf(token: string): number {
  const letters = token.match(/\p{L}/gu)?.length ?? 0;
  const digits = token.match(/\p{N}/gu)?.length ?? 0;
  let weight = PER_WORD + letters + digits * PER_DIGIT;
  if (/[.!?…]["'”’)]*$/.test(token)) weight += SENTENCE_PAUSE;
  else if (/[,;:—–]["'”’)]*$/.test(token)) weight += CLAUSE_PAUSE;
  return weight;
}
