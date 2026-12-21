// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import { extract } from '../src/extract/extract.ts';
import type { Article } from '../src/shared/article.ts';

beforeEach(() => {
  // jsdom has no layout; inline styles are enough here.
  Element.prototype.checkVisibility = function (this: HTMLElement) {
    return !['none', 'contents'].includes(this.style?.display); // like Chrome
  };
});

function read(body: string, { title = 'Story title', readCode = false } = {}): Article {
  document.documentElement.innerHTML = `<head><title>${title}</title></head><body>${body}</body>`;
  const result = extract('page', { readCode });
  if ('error' in result) throw new Error(result.error);
  return result;
}
const texts = (article: Article) => article.segments.map((s) => s.text);

const SENTENCE = 'This is a real sentence of the article body, with commas, and content. ';
const PARAGRAPH = `<p>${SENTENCE.repeat(6)}</p>`;

describe('finding the article', () => {
  it.each(['content has-sidebar', 'sidebar-layout', 'share-container', 'post comments-open'])(
    'keeps an article inside class="%s"',
    (name) => {
      const article = read(`<h1>Story title</h1><div class="${name}">${PARAGRAPH.repeat(4)}</div>`);
      expect(texts(article).join(' ')).toContain('This is a real sentence');
    },
  );

  it('drops page furniture and comments, even long ones', () => {
    const article = read(
      `<article><h1>Story title</h1>${PARAGRAPH.repeat(3)}
        <div class="newsletter-signup"><p>Subscribe now!</p></div></article>
      <div id="comments"><p>${'First! Great story. '.repeat(200)}</p></div>`,
    );
    expect(texts(article).join(' ')).not.toMatch(/Subscribe|First!/);
  });

  it('never reads hidden text, on short pages neither', () => {
    const article = read('<main><p>Visible short text.</p><p style="display:none">Hidden text.</p></main>');
    expect(texts(article)).toEqual(['Story title', 'Visible short text.']);
    expect(document.body.innerHTML).not.toContain('data-tabspeaker'); // the page is left as it was
  });

  it('reads content inside display: contents, which has no box of its own', () => {
    const article = read('<main style="display: contents"><p>Visible text.</p></main>');
    expect(texts(article)).toEqual(['Story title', 'Visible text.']);
  });

  it('reads block-built pages in page order', () => {
    const article = read(
      `<div><div data-block="headline"><h1>Big news</h1></div><div data-block="byline">By Bob</div>
      <div data-block="text"><p>First part.</p></div>
      <div data-block="image"><figcaption>A photo</figcaption></div>
      <div data-block="text"><p>Second part.</p></div></div>`,
    );
    expect(texts(article)).toEqual(['Big news', 'First part.', 'Figure: A photo', 'Second part.']);
  });
});

describe('segments', () => {
  const bodyOf = (html: string, options = {}) => read(`<main>${html}</main>`, options).segments.slice(1);

  it('describes quotes, lists, code and tables', () => {
    const html = `<blockquote><p>To be.</p></blockquote><ol><li>One<ul><li>Inner</li></ul></li><li>Two</li></ol>
      <pre>x = 1</pre><table><tr><td>1</td></tr><tr><td>2</td></tr></table>`;
    expect(bodyOf(html)).toEqual([
      { kind: 'note', text: 'Quote.' },
      { kind: 'quote', text: 'To be.' },
      { kind: 'note', text: 'End of quote.' },
      { kind: 'li', text: '1. One' },
      { kind: 'li', text: 'Inner' },
      { kind: 'li', text: '2. Two' },
      { kind: 'note', text: 'Code block skipped.' },
      { kind: 'note', text: 'Table with 2 rows skipped.' },
    ]);
    expect(bodyOf('<pre>x = 1</pre>', { readCode: true })[0]!.text).toBe('x = 1');
  });

  it('skips back matter until the next heading of the same level', () => {
    const html = '<h2>References</h2><p>[1] Book</p><h3>Deeper</h3><p>More</p><h2>Next</h2><p>Text.</p>';
    expect(bodyOf(html).map((s) => s.text)).toEqual(['Next', 'Text.']);
  });

  it('skips a table of contents with its label', () => {
    const items = ['a', 'b', 'c'].map((x) => `<li><a href="#${x}">${x} part</a></li>`).join('');
    expect(bodyOf(`<p>In this article:</p><ul>${items}</ul><p>Text.</p>`).map((s) => s.text)).toEqual([
      'Text.',
    ]);
  });

  it('cleans up footnote marks, addresses and emoji', () => {
    const html = '<p>Fact<sup>[3]</sup> is 🎉 here [citation needed] , see https://x.org/a now.</p>';
    expect(bodyOf(html)[0]!.text).toBe('Fact is here, see now.');
  });
});

describe('title', () => {
  it('removes the site name and does not repeat the headline', () => {
    expect(texts(read('<main><p>Text.</p></main>', { title: 'Story — My Site' }))).toEqual([
      'Story',
      'Text.',
    ]);
    expect(texts(read('<main><h2>Story title</h2><p>Text.</p></main>'))).toEqual(['Story title', 'Text.']);
  });
});

describe('selection', () => {
  it('reads the selected text, also in a text field', () => {
    document.body.innerHTML = '<p>One <b>two</b> three.</p><textarea>first\n\nsecond</textarea>';
    expect(extract('selection', { readCode: false })).toHaveProperty('error');
    window.getSelection()!.selectAllChildren(document.querySelector('p')!);
    expect(texts(extract('selection', { readCode: false }) as Article)).toEqual(['One two three.']);
    const field = document.querySelector('textarea')!;
    field.focus();
    field.setSelectionRange(0, field.value.length);
    expect(texts(extract('selection', { readCode: false }) as Article)).toEqual(['first', 'second']);
  });
});
