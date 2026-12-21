// The keyboard's media keys and the system's "now playing" display.
import type { Article } from '../shared/article.ts';
import type { Reader, ReaderState } from './reader.ts';

export function connectMediaKeys(reader: Reader, stop: () => void): void {
  const on = (action: MediaSessionAction, handler: () => void) =>
    navigator.mediaSession.setActionHandler(action, handler);
  on('play', () => {
    if (reader.state !== 'playing') reader.togglePlay();
  });
  on('pause', () => {
    if (reader.state === 'playing') reader.togglePlay();
  });
  on('nexttrack', () => reader.nextParagraph());
  on('previoustrack', () => reader.previousParagraph());
  on('stop', stop);
}

export function showNowPlaying({ title, url }: Article): void {
  navigator.mediaSession.metadata = new MediaMetadata({
    title: title || 'TabSpeaker',
    artist: siteName(url),
  });
}

export function showPlaybackState(state: ReaderState): void {
  navigator.mediaSession.playbackState = state === 'playing' ? 'playing' : 'paused';
}

function siteName(url: string): string {
  return URL.canParse(url) ? new URL(url).hostname.replace(/^www\./, '') : '';
}
