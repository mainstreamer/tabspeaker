// Makes a copy of the page without what isn't part of the article. The page itself isn't changed.
import { BLOCK } from './block-article.ts';
import { clean, isTiny, removeAll, words } from './text.ts';

const HIDDEN_MARK = 'data-tabspeaker-hidden';

const FURNITURE =
  'script, style, noscript, template, nav, aside, footer, form, dialog, button, iframe, [hidden], ' +
  '[role="navigation"], [role="complementary"], [role="banner"], [role="contentinfo"], ' +
  '[role="dialog"], [role="alertdialog"], [role="search"], .mw-editsection';
const HEADING_ANCHORS = '.headerlink, a.anchor, a.heading-anchor, a.anchor-link';

// Class and id words that mark page furniture.
const COMMENT_WORDS = new Set(['comments', 'comment', 'disqus']);
const NOISE_WORDS = new Set([
  'cookie',
  'cookies',
  'consent',
  'gdpr',
  'newsletter',
  'subscribe',
  'subscription',
  'paywall',
  'share',
  'sharing',
  'social',
  'related',
  'recommended',
  'recirculation',
  'promo',
  'advert',
  'advertisement',
  'ad',
  'ads',
  'sponsored',
  'breadcrumb',
  'breadcrumbs',
  'toc',
  'sidebar',
  'popup',
  'modal',
  'banner',
  'skip',
]);
// Names that describe an element's surroundings or state, not the element: "has-sidebar", "comments-open".
const DESCRIPTIVE_NAME = /^(has|with|without|no|is|not)[-_]|[-_](open|closed|enabled|disabled)$/i;
// An element with this share of the page's paragraph text is the article, whatever it's called.
const MAIN_TEXT_SHARE = 0.5;

export function copyWithoutFurniture(page: Document): Document {
  const copy = copyVisible(page);
  removeAll(copy, FURNITURE);
  removeAll(copy, HEADING_ANCHORS, isTiny); // "#", "¶"; but MDN puts the heading text in here
  unwrapHeadings(copy);
  // The site's header, but not an article's own, which holds the headline.
  removeAll(copy, 'header', (el) => !el.closest('article, main, [role="main"]'));
  removeNoise(copy);
  return copy;
}

/** A copy without the elements that are invisible in the page (which only the page itself can tell). */
function copyVisible(page: Document): Document {
  const marked: Element[] = [];
  for (const el of page.body?.querySelectorAll('*') ?? []) {
    if (el.parentElement?.closest(`[${HIDDEN_MARK}]`)) continue; // inside a hidden one
    if (!isHidden(el)) continue;
    el.setAttribute(HIDDEN_MARK, '');
    marked.push(el);
  }
  const copy = page.cloneNode(true) as Document;
  for (const el of marked) el.removeAttribute(HIDDEN_MARK);
  removeAll(copy, `[${HIDDEN_MARK}]`);
  return copy;
}

function isHidden(el: Element): boolean {
  if (el.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return false;
  // "display: contents" has no box of its own, so it counts as invisible, but its children are shown.
  return getComputedStyle(el).display !== 'contents';
}

/** <div><h2>…</h2></div> becomes <h2>…</h2>, so that Readability keeps the heading. */
function unwrapHeadings(doc: Document): void {
  for (const heading of doc.querySelectorAll('h1, h2, h3, h4, h5, h6')) {
    const parent = heading.parentElement;
    if (parent?.tagName !== 'DIV' || parent.children.length !== 1 || parent.matches(BLOCK)) continue;
    if (clean(parent.textContent) === clean(heading.textContent)) parent.replaceWith(heading);
  }
}

function removeNoise(doc: Document): void {
  const allText = paragraphText(doc);
  const isArticle = (el: Element) => allText > 0 && paragraphText(el) / allText >= MAIN_TEXT_SHARE;
  removeAll(doc, '[class], [id]', (el) => {
    if (!el.isConnected || el.matches('html, body, article, main') || el.querySelector('article, main, h1')) {
      return false;
    }
    const names = [...el.classList, el.id].filter((name) => !DESCRIPTIVE_NAME.test(name)).flatMap(words);
    // Comments can be longer than the article, so their length says nothing.
    if (names.some((word) => COMMENT_WORDS.has(word))) return true;
    return names.some((word) => NOISE_WORDS.has(word)) && !isArticle(el);
  });
}

function paragraphText(root: ParentNode): number {
  let length = 0;
  for (const p of root.querySelectorAll('p')) length += p.textContent.length;
  return length;
}
