// What the page extractor hands to the panel.

export type SegmentKind = 'heading' | 'p' | 'li' | 'quote' | 'note' | 'caption';

/** A piece of the article that is read as one paragraph. */
export interface Segment {
  kind: SegmentKind;
  text: string;
  /** Headings only: 1 to 6. */
  level?: number;
}

export interface Article {
  title: string;
  url: string;
  segments: Segment[];
}

export type ReadMode = 'page' | 'selection';

export interface ExtractOptions {
  readCode: boolean;
}

export type ExtractResult = Article | { error: string };
