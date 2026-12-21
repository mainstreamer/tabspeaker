// Shows the article in the panel and highlights what is being read.
import type { Article, Segment } from '../shared/article.ts';
import type { Clip } from '../shared/engine-protocol.ts';
import type { Chunk } from './chunks.ts';
import { estimateWordTimes } from './word-times.ts';

const SCROLL_PAUSE_MS = 5000; // don't scroll by ourselves for this long after the user did

export class ArticleView {
  private chunks: { chunk: Chunk; el: HTMLElement }[] = [];
  private paragraphs: HTMLElement[] = [];
  private words: { el: HTMLElement; time: number }[] = [];
  private current: HTMLElement | null = null;
  private litWord: HTMLElement | null = null;
  private lastUserScroll = 0;

  constructor(
    private readonly root: HTMLElement,
    private readonly progressBar: HTMLElement,
    onChunkClick: (index: number) => void,
  ) {
    root.addEventListener('click', ({ target }) => {
      if (!getSelection()?.isCollapsed) return; // let the user select text without jumping
      const index = this.chunks.findIndex(({ el }) => el.contains(target as Node));
      if (index >= 0) onChunkClick(index);
    });
    for (const event of ['wheel', 'touchmove']) {
      root.addEventListener(event, () => (this.lastUserScroll = Date.now()), { passive: true });
    }
  }

  show(article: Article, chunks: Chunk[]): void {
    this.current = null;
    this.clearWords();
    this.chunks = chunks.map((chunk) => {
      const el = document.createElement('span');
      el.className = 'chunk';
      el.textContent = chunk.text;
      return { chunk, el };
    });
    this.paragraphs = article.segments.map(createParagraph);
    for (const { chunk, el } of this.chunks) {
      const paragraph = this.paragraphs[chunk.segment]!;
      if (paragraph.hasChildNodes()) paragraph.append(' ');
      paragraph.append(el);
    }
    this.root.replaceChildren(...this.paragraphs);
    this.root.scrollTop = 0;
    this.showProgress(0);
  }

  /** Marks the current chunk. With its clip, its words can be highlighted as they are spoken. */
  setCurrent(index: number, clip: Clip | null): void {
    const entry = this.chunks[index];
    if (!entry) return;
    this.current?.classList.remove('current');
    this.current = entry.el;
    entry.el.classList.add('current');
    this.paragraphs.forEach((el, i) => el.classList.toggle('done', i < entry.chunk.segment));

    this.clearWords();
    if (clip) this.wrapWords(entry.el, entry.chunk.text, clip);
    if (Date.now() - this.lastUserScroll > SCROLL_PAUSE_MS) {
      entry.el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
    this.showProgress((index + 1) / this.chunks.length);
  }

  /** Highlights the word spoken at this time in the current clip. */
  highlightWordAt(time: number): void {
    const word = this.words.findLast((w) => w.time <= time)?.el ?? null;
    if (word === this.litWord) return;
    this.litWord?.classList.remove('now');
    word?.classList.add('now');
    this.litWord = word;
  }

  /** Back to how it looked before reading. */
  reset(): void {
    this.current?.classList.remove('current');
    this.current = null;
    this.clearWords();
    for (const el of this.paragraphs) el.classList.remove('done');
    this.showProgress(0);
  }

  private wrapWords(el: HTMLElement, text: string, clip: Clip): void {
    const nodes: Node[] = [];
    let end = 0;
    for (const { from, to, time } of estimateWordTimes(text, clip.speechStart, clip.speechEnd)) {
      const word = document.createElement('span');
      word.className = 'w';
      word.textContent = text.slice(from, to);
      nodes.push(document.createTextNode(text.slice(end, from)), word);
      this.words.push({ el: word, time });
      end = to;
    }
    nodes.push(document.createTextNode(text.slice(end)));
    el.replaceChildren(...nodes);
  }

  private clearWords(): void {
    this.litWord?.classList.remove('now');
    this.litWord = null;
    this.words = [];
  }

  private showProgress(fraction: number): void {
    this.progressBar.style.width = `${fraction * 100}%`;
  }
}

function createParagraph({ kind, level = 2 }: Segment): HTMLElement {
  const tag = kind === 'heading' ? `h${Math.min(Math.max(level, 1), 4)}` : kind === 'li' ? 'div' : 'p';
  const el = document.createElement(tag);
  el.className = `seg seg-${kind}`;
  return el;
}
