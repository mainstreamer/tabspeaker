// Runs inside the page: turns its main content, or the selection, into segments to read.
import { Readability } from '@mozilla/readability';
import type { ExtractOptions, ExtractResult, ReadMode } from '../shared/article.ts';
import { addBlockArticle } from './block-article.ts';
import { copyWithoutFurniture } from './page-copy.ts';
import { SegmentBuilder } from './segment-builder.ts';
import { addTitleAndByline, chooseTitle } from './title.ts';

const MIN_ARTICLE_CHARS = 200; // with less than this, Readability has missed the article

export function extract(mode: ReadMode, options: ExtractOptions): ExtractResult {
  return mode === 'selection' ? extractSelection(options) : extractArticle(options);
}

function extractArticle(options: ExtractOptions): ExtractResult {
  const copy = copyWithoutFurniture(document);
  const builder = new SegmentBuilder(options);
  const { title, byline } = addMainContent(copy, builder);
  const chosenTitle = chooseTitle(document, title);
  addTitleAndByline(builder.segments, chosenTitle, byline);
  return { title: chosenTitle, url: location.href, segments: builder.segments };
}

function addMainContent(copy: Document, builder: SegmentBuilder): { title: string; byline: string } {
  addBlockArticle(copy, builder);
  if (builder.segments.length) {
    const headline = builder.segments.find(({ level }) => level === 1);
    return { title: headline?.text ?? document.title, byline: '' };
  }

  const article = runReadability(copy);
  if (article?.content && (article.textContent?.trim().length ?? 0) > MIN_ARTICLE_CHARS) {
    builder.addContents(new DOMParser().parseFromString(article.content, 'text/html').body);
    return { title: article.title || document.title, byline: article.byline ?? '' };
  }

  builder.addContents(copy.querySelector('article, main, [role="main"]') ?? copy.body);
  return { title: document.title, byline: '' };
}

function runReadability(doc: Document) {
  try {
    const own = doc.cloneNode(true) as Document; // Readability takes the document apart
    return new Readability(own, { charThreshold: 300 }).parse();
  } catch {
    return null;
  }
}

function extractSelection(options: ExtractOptions): ExtractResult {
  const builder = new SegmentBuilder(options);
  const fieldText = selectionInField(document.activeElement);
  const selection = window.getSelection();
  if (fieldText) {
    for (const paragraph of fieldText.split(/\n\s*\n/)) builder.add('p', paragraph);
  } else if (selection && !selection.isCollapsed) {
    const box = document.createElement('div');
    for (let i = 0; i < selection.rangeCount; i++) box.append(selection.getRangeAt(i).cloneContents());
    builder.addContents(box);
    if (!builder.segments.length) builder.add('p', selection.toString());
  } else {
    return { error: 'Nothing is selected on the page.' };
  }
  return { title: document.title, url: location.href, segments: builder.segments };
}

/** Text selected in an input or text area, which the page's selection doesn't include. */
function selectionInField(el: Element | null): string {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement)) return '';
  return el.value.slice(el.selectionStart ?? 0, el.selectionEnd ?? 0);
}
