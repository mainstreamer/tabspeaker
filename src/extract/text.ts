// Text cleanup shared by the extractor.

export const BLOCK_CONTENT = 'p, div, ul, ol, h1, h2, h3, h4, h5, h6, blockquote, pre, table, figure';

const NOT_SPOKEN =
  'script, style, noscript, button, svg, img, .mw-editsection, sup.reference, ' +
  '.visually-hidden, .sr-only, .screen-reader-text, .screen-reader-only';
const FOOTNOTE_MARK = /^\s*\[?\s*(\d+|[a-z])\s*\]?\s*$/i;

/** Removes what shouldn't be spoken from plain text. */
export function clean(text: string | null | undefined): string {
  return (text ?? '')
    .replace(/https?:\/\/\S+/g, ' ') // bare URLs
    .replace(/\[(?:\d+|[a-z]|citation needed|edit|note \d+)\]/gi, ' ') // [1], [a], [edit]
    .replace(/(^|\s)\d{1,3}\](?=\s)/g, '$1') // "25]" left from split footnotes
    .replace(/[\u2191\u21A9\u2934\u2B06]\uFE0E?/g, ' ') // ↑ ↩ back-reference arrows
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, ' ') // emoji
    .replace(/[\u200B-\u200D\uFEFF]/g, '') // invisible characters
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;:!?])/g, '$1')
    .trim();
}

/** The speakable text of an element. */
export function textOf(el: Element): string {
  const copy = el.cloneNode(true) as Element;
  removeAll(copy, NOT_SPOKEN);
  removeAll(copy, 'sup', (e) => FOOTNOTE_MARK.test(e.textContent));
  removeAll(copy, '[aria-hidden="true"]', isTiny); // heading "#" anchors, icons
  return clean(copy.textContent);
}

export function removeAll(root: ParentNode, selector: string, condition = (_: Element) => true): void {
  for (const el of root.querySelectorAll(selector)) if (condition(el)) el.remove();
}

export const isTiny = (el: Element): boolean => el.textContent.trim().length < 3;

/** Lower-case words, Latin letters only. */
export const words = (text: string): string[] =>
  text
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter(Boolean);

/** Are these two headlines the same, or does one begin with or contain the other's start? */
export function isSimilar(a: string, b: string): boolean {
  const x = words(a).join(' ');
  const y = words(b).join(' ');
  if (!x || !y) return false;
  return x.includes(y.slice(0, 40)) || y.includes(x.slice(0, 40));
}
