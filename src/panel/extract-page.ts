// Gets the article out of a browser tab by running extract.js in it.
import type { Article, ExtractOptions, ExtractResult, ReadMode } from '../shared/article.ts';
import { errorText } from '../shared/engine-text.ts';

export async function extractPage(mode: ReadMode, options: ExtractOptions, tabId?: number): Promise<Article> {
  const id = tabId ?? (await activeTabId());
  await chrome.scripting.executeScript({ target: { tabId: id }, files: ['build/extract.js'] });
  const [injection] = await chrome.scripting.executeScript({
    target: { tabId: id },
    func: (m: ReadMode, o: ExtractOptions): ExtractResult => globalThis.TABSPEAKER_extract(m, o),
    args: [mode, options],
  });
  const result = injection?.result as ExtractResult | undefined;
  if (!result) throw new Error('Extraction returned nothing.');
  if ('error' in result) throw new Error(result.error);
  if (!result.segments.length) throw new Error('No readable text found on this page.');
  return result;
}

async function activeTabId(): Promise<number> {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id === undefined) throw new Error('No active tab.');
  return tab.id;
}

/** Explains why a page couldn't be read. Chrome's own messages are the only clue there is. */
export function explainExtractError(e: unknown): string {
  const message = errorText(e);
  if (/(chrome|edge|brave):\/\/|about:|extensions gallery|chrome-extension|devtools:/i.test(message)) {
    return "This page can't be read: browser pages, the Web Store and the built-in PDF viewer are off-limits to extensions.";
  }
  if (/Cannot access|must request permission|Missing host permission/i.test(message)) {
    // The user switched tabs or followed a link since they last asked.
    return (
      'To read this page, click the extension icon in the toolbar while on it, or press Alt+Shift+R, ' +
      'or right-click the page → Read page aloud. Chrome only lets the extension see a page you ask it to read. ' +
      "(To use the panel's buttons on any page instead, turn on access to all sites under ⚙.)"
    );
  }
  return message;
}
