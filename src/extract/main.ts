// Entry point of build/extract.js, which the panel runs in the page on every "Read".
import type { ExtractOptions, ExtractResult, ReadMode } from '../shared/article.ts';
import { extract } from './extract.ts';

declare global {
  // A `var`, because only those become properties of globalThis.
  var TABSPEAKER_extract: (mode: ReadMode, options: ExtractOptions) => ExtractResult;
}

globalThis.TABSPEAKER_extract = extract;
