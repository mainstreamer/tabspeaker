// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { expect, it, vi } from 'vitest';
import type { Article } from '../src/shared/article.ts';
import { fakeStorage, settle } from './helpers.ts';

const pending: ((article: Article) => void)[] = [];
vi.mock('../src/panel/extract-page.ts', () => ({
  extractPage: () => new Promise<Article>((resolve) => pending.push(resolve)),
  explainExtractError: String,
}));
vi.mock('../src/panel/player.ts', () => ({
  WebAudioPlayer: class {
    dry = true;
    ahead = 0;
    position = 0;
    add() {}
    finish() {}
    clear() {}
    pause() {}
    resume = async () => true;
  },
}));

const article = (title: string): Article => ({
  title,
  url: 'https://x.org/',
  segments: [{ kind: 'p', text: title }],
});

it('shows the page asked for last, even if an earlier one arrives later', async () => {
  const html = readFileSync('extension/panel.html', 'utf8');
  document.body.innerHTML = new DOMParser().parseFromString(html, 'text/html').body.innerHTML;
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal(
    'Worker',
    class {
      postMessage() {}
      terminate() {}
    },
  );
  vi.stubGlobal('MediaMetadata', class {});
  Object.defineProperty(navigator, 'mediaSession', { value: { setActionHandler() {} } });
  vi.stubGlobal('chrome', {
    storage: { local: fakeStorage(), session: fakeStorage() },
    windows: { getCurrent: async () => ({ id: 1 }) },
    permissions: { contains: async () => false },
  });
  await import('../src/panel/panel.ts');

  document.getElementById('readPage')!.click();
  document.getElementById('readPage')!.click();
  pending[1]!(article('Newer page'));
  await settle();
  pending[0]!(article('Older page'));
  await settle();
  expect(document.getElementById('doc')!.textContent).toBe('Newer page');
});
