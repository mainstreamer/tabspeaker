import type { Segment } from '../shared/article.ts';
import { clean, isSimilar } from './text.ts';

const SITE_NAME = /\s+[|\-–—·:]\s+[^|\-–—·:]{1,40}$/; // "Story — Site Name"
const TITLE_WITHIN = 3; // the article's own headline is expected among this many first segments

/** Picks the title to read: the headline on the page if it matches, without the site's name. */
export function chooseTitle(page: Document, candidate: string): string {
  const title = clean(candidate);
  const h1 = page.querySelector('main h1, article h1') ?? page.querySelector('h1');
  const headline = clean(h1?.textContent);
  if (headline.length > 3 && title.toLowerCase().includes(headline.toLowerCase())) return headline;
  return title.replace(SITE_NAME, '') || title;
}

/** Puts the title in front, unless the article begins with it, and the author's name after it. */
export function addTitleAndByline(segments: Segment[], title: string, byline: string): void {
  const firstHeading = segments.findIndex(({ kind }) => kind === 'heading');
  const startsWithTitle =
    firstHeading >= 0 && firstHeading < TITLE_WITHIN && isSimilar(segments[firstHeading]!.text, title);
  let titleIndex = Math.max(0, firstHeading);
  if (title && !startsWithTitle) {
    segments.unshift({ kind: 'heading', level: 1, text: title });
    titleIndex = 0;
  }

  const author = clean(byline);
  if (!author || author.length >= 120 || segments.some(({ text }) => text.includes(author))) return;
  const text = /^by\b/i.test(author) ? author : `By ${author}`;
  segments.splice(titleIndex + 1, 0, { kind: 'note', text });
}
