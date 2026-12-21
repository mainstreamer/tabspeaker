// Walks through article HTML and turns it into segments.
import type { Segment, SegmentKind } from '../shared/article.ts';
import { BLOCK_CONTENT, clean, removeAll, textOf } from './text.ts';

const BLOCK_TAGS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'details',
  'dialog',
  'dd',
  'div',
  'dl',
  'dt',
  'fieldset',
  'figcaption',
  'figure',
  'footer',
  'form',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hgroup',
  'hr',
  'li',
  'main',
  'nav',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
  'summary',
  'tbody',
  'thead',
  'tr',
  'td',
  'th',
]);
const SKIPPED_TAGS = new Set([
  'script',
  'style',
  'noscript',
  'template',
  'img',
  'picture',
  'video',
  'audio',
  'iframe',
  'svg',
  'canvas',
  'hr',
  'br',
  'button',
  'input',
  'select',
  'textarea',
  'form',
  'nav',
  'aside',
  'footer',
  'math',
  'object',
  'embed',
  'map',
]);
// Headings of sections that aren't worth reading.
const BACK_MATTER =
  /^(references?|notes?|footnotes|endnotes|citations|sources|bibliography|external links|further reading|see also|related (articles|posts|stories)|comments?|share this( article| post)?|tags)$/i;

const tagOf = (el: Element): string => el.tagName.toLowerCase();
const isElement = (node: Node): node is Element => node.nodeType === Node.ELEMENT_NODE;
const isText = (node: Node): boolean => node.nodeType === Node.TEXT_NODE;

export class SegmentBuilder {
  readonly segments: Segment[] = [];
  private quoteDepth = 0;
  /** Level of the back-matter heading we're under; the next one of that level or higher ends it. */
  private skippedLevel = 0;

  constructor(private readonly options: { readCode: boolean }) {}

  add(kind: SegmentKind, rawText: string): void {
    const text = clean(rawText);
    if (!/[\p{L}\p{N}]/u.test(text) || this.segments.at(-1)?.text === text) return;
    const quoted = this.quoteDepth > 0 && (kind === 'p' || kind === 'li');
    this.segments.push({ kind: quoted ? 'quote' : kind, text });
  }

  addHeading(text: string, level: number): void {
    const count = this.segments.length;
    this.add('heading', text);
    if (this.segments.length > count) this.segments.at(-1)!.level = level;
  }

  addCaption(what: 'Figure' | 'Table', caption: Element | null): void {
    const text = caption && textOf(caption);
    if (text) this.add('caption', `${what}: ${text}`);
  }

  /** Reads everything inside a node. Runs of text and inline elements become paragraphs. */
  addContents(parent: Node): void {
    let inline: Node[] = [];
    const flush = () => {
      if (inline.length && !this.skippedLevel) this.add('p', textOfNodes(inline));
      inline = [];
    };
    for (const node of [...parent.childNodes]) {
      if (isText(node)) inline.push(node);
      if (!isElement(node)) continue;
      const tag = tagOf(node);
      if (tag === 'br') {
        inline.push(document.createTextNode(' '));
      } else if (SKIPPED_TAGS.has(tag)) {
        continue;
      } else if (isBlock(node)) {
        flush();
        this.addBlock(node);
      } else {
        inline.push(node);
      }
    }
    flush();
  }

  private addBlock(el: Element): void {
    const tag = tagOf(el);
    if (/^h[1-6]$/.test(tag)) return this.addHeadingElement(el, Number(tag[1]));
    if (this.skippedLevel) return;
    switch (tag) {
      case 'figcaption':
        return this.addCaption('Figure', el);
      case 'p':
      case 'dt':
      case 'dd':
      case 'summary':
        // Most of these are plain text, but some sites nest blocks in them.
        if (el.querySelector('p, div, ul, ol, blockquote, pre, table')) return this.addContents(el);
        return this.add('p', textOf(el));
      case 'ul':
      case 'ol':
        return this.addList(el);
      case 'li':
        return this.addListItem(el, '');
      case 'blockquote':
        return this.addQuote(el);
      case 'pre':
        if (this.options.readCode) return this.add('p', el.textContent);
        return this.add('note', 'Code block skipped.');
      case 'table':
        return this.addTable(el);
      case 'figure':
        return this.addFigure(el);
      default:
        return this.addContents(el); // div, section, article, header, details, dl, ...
    }
  }

  private addHeadingElement(el: Element, level: number): void {
    if (this.skippedLevel && level > this.skippedLevel) return;
    const text = textOf(el);
    this.skippedLevel = BACK_MATTER.test(text) ? level : 0;
    if (!this.skippedLevel) this.addHeading(text, level);
  }

  private addQuote(el: Element): void {
    this.add('note', 'Quote.');
    this.quoteDepth++;
    this.addContents(el);
    this.quoteDepth--;
    this.add('note', 'End of quote.');
  }

  private addTable(el: Element): void {
    this.addCaption('Table', el.querySelector('caption'));
    const rows = el.querySelectorAll('tr').length;
    this.add('note', rows > 1 ? `Table with ${rows} rows skipped.` : 'Table skipped.');
  }

  private addFigure(el: Element): void {
    const content = el.querySelector('pre') ?? el.querySelector('table') ?? el.querySelector('blockquote');
    if (content) this.addBlock(content);
    this.addCaption('Figure', el.querySelector('figcaption'));
  }

  private addList(list: Element): void {
    if (isTableOfContents(list)) {
      const previous = this.segments.at(-1); // e.g. "In this article:"
      if (previous?.kind === 'p' && previous.text.length < 40 && previous.text.endsWith(':')) {
        this.segments.pop();
      }
      return;
    }
    let number = 0;
    for (const item of list.children) {
      if (tagOf(item) === 'li') this.addListItem(item, tagOf(list) === 'ol' ? `${++number}. ` : '');
      else this.addContents(item);
    }
  }

  private addListItem(item: Element, prefix: string): void {
    const text = textOf(withoutLists(item));
    if (text) this.add('li', prefix + text);
    for (const list of item.querySelectorAll('ul, ol')) {
      if (list.parentElement?.closest('li') === item) this.addList(list);
    }
  }
}

function isBlock(el: Element): boolean {
  // An inline element (e.g. <a> or <span>) around block content acts as a block.
  return BLOCK_TAGS.has(tagOf(el)) || el.querySelector(BLOCK_CONTENT) !== null;
}

function textOfNodes(nodes: Node[]): string {
  const box = document.createElement('div');
  box.append(...nodes.map((node) => node.cloneNode(true)));
  return textOf(box);
}

function withoutLists(item: Element): Element {
  const copy = item.cloneNode(true) as Element;
  removeAll(copy, 'ul, ol');
  return copy;
}

/** A list in which every item is just a link to a place in this page. */
function isTableOfContents(list: Element): boolean {
  const items = [...list.querySelectorAll('li')];
  return items.length >= 3 && items.every(isLinkIntoThisPage);
}

function isLinkIntoThisPage(item: Element): boolean {
  const link = item.querySelector('a[href]');
  const href = link?.getAttribute('href');
  if (!link || !href || !URL.canParse(href, location.href)) return false;
  const url = new URL(href, location.href);
  if (!url.hash || url.origin + url.pathname !== location.origin + location.pathname) return false;
  const ownText = clean(withoutLists(item).textContent);
  return ownText.length <= clean(link.textContent).length + 6;
}
