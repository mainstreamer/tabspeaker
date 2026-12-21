// How the background script asks the side panel to read a tab: through session storage, because
// the panel may still be opening when the request is made.
import type { ReadMode } from './article.ts';

export interface ReadRequest {
  mode: ReadMode;
  tabId: number;
  windowId: number;
  /** Date.now() at the click. */
  time: number;
}
