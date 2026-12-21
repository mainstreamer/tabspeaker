// The side panel: connects the page's controls, the reader and the voice engine.
import type { ReadMode } from '../shared/article.ts';
import { button, element, input, select } from '../shared/dom.ts';
import { EngineClient, isAbort } from '../shared/engine-client.ts';
import type { DevicePreference, EngineInfo } from '../shared/engine-protocol.ts';
import { describeCpuReason, describeDevice, errorText } from '../shared/engine-text.ts';
import { isModelDownloaded } from '../shared/model-storage.ts';
import type { ReadRequest } from '../shared/read-request.ts';
import { loadSettings, saveSetting } from '../shared/settings.ts';
import { ArticleView } from './article-view.ts';
import { chunkArticle, type Chunk } from './chunks.ts';
import { explainExtractError, extractPage } from './extract-page.ts';
import { connectMediaKeys, showNowPlaying, showPlaybackState } from './media-session.ts';
import { WebAudioPlayer } from './player.ts';
import { Reader, type ReaderState } from './reader.ts';
import { connectSiteAccess } from './site-access.ts';
import { StatusLine } from './status-line.ts';
import { fillVoiceList } from './voices.ts';

const WORDS_PER_MINUTE = 170;
const REQUEST_MAX_AGE_MS = 15_000; // an older read request is from a panel that never opened

const settings = await loadSettings();
const engine = new EngineClient();
const status = new StatusLine(element('status'));
const setupNote = element('setupNote'); // looked up now: showing an article removes it from the page

const reader = new Reader(
  new WebAudioPlayer(),
  async (text, { voice, speed }, signal) => {
    await loadEngine();
    return engine.synth({ text, voice, speed }, signal);
  },
  settings,
  {
    onState: showState,
    onChunk: (index, clip) => view.setCurrent(index, clip),
    onWaiting: (waiting) => status.setWaiting(waiting),
    onAutoplayBlocked: () => status.setMessage('The browser blocked autoplay. Press ▶ to start.'),
    onError: showEngineError,
  },
);
const view = new ArticleView(element('doc'), element('progressBar'), (index) => reader.playFrom(index));

// ---------- reading ----------

let hasArticle = false;
let articleSummary = '';
let latestRead = 0;

async function readTab(mode: ReadMode, tabId?: number): Promise<void> {
  const thisRead = ++latestRead;
  reader.stop();
  loadEngine().catch(showEngineError); // while the page is being read, to save time
  status.setMessage(mode === 'selection' ? 'Reading selection…' : 'Finding the article…');
  try {
    const article = await extractPage(mode, { readCode: settings.readCode }, tabId);
    if (thisRead !== latestRead) return; // another page was asked for meanwhile
    const chunks = chunkArticle(article);
    hasArticle = true;
    view.show(article, chunks);
    showNowPlaying(article);
    articleSummary = `${article.segments.length} paragraphs · about ${minutesToRead(chunks)} min`;
    reader.setChunks(chunks);
    reader.playFrom(0);
  } catch (e) {
    if (thisRead === latestRead) status.setError(explainExtractError(e));
  }
}

function minutesToRead(chunks: Chunk[]): number {
  const words = chunks.reduce((sum, { text }) => sum + text.split(/\s+/).length, 0);
  return Math.max(1, Math.round(words / (WORDS_PER_MINUTE * settings.speed)));
}

function togglePlay(): void {
  if (hasArticle) reader.togglePlay();
  else void readTab('page');
}

function stopReading(): void {
  latestRead++;
  reader.stop();
  view.reset();
  status.setMessage('Stopped.');
}

function showState(state: ReaderState): void {
  const playing = state === 'playing';
  button('play').textContent = playing ? '⏸' : '▶';
  button('play').ariaLabel = playing ? 'Pause' : 'Play';
  for (const id of ['prev', 'next', 'stop']) button(id).disabled = !hasArticle;
  if (hasArticle) showPlaybackState(state);
  if (state === 'finished') status.setMessage('Finished.');
  if (playing) {
    status.setMessage(articleSummary);
    requestAnimationFrame(followWords);
  }
}

let following = 0;
function followWords(): void {
  cancelAnimationFrame(following); // only one loop, however often Play is pressed
  if (reader.state !== 'playing') return;
  view.highlightWordAt(reader.position);
  following = requestAnimationFrame(followWords);
}

/** Reads the page the user asked for with the toolbar icon, the context menu or a shortcut. */
async function handleRequests(): Promise<void> {
  const windowId = (await chrome.windows.getCurrent()).id;
  let lastTime = 0;
  const handle = (request: ReadRequest | undefined) => {
    if (!request || request.windowId !== windowId || request.time <= lastTime) return;
    lastTime = request.time;
    void chrome.storage.session.remove('request');
    void readTab(request.mode, request.tabId);
  };
  chrome.storage.session.onChanged.addListener(({ request }) => handle(request?.newValue as ReadRequest));
  const { request } = await chrome.storage.session.get<{ request?: ReadRequest }>('request');
  if (request && Date.now() - request.time < REQUEST_MAX_AGE_MS) handle(request);
}

// ---------- voice engine ----------

/** Loads the engine if it isn't loaded yet, showing the progress. */
async function loadEngine(): Promise<EngineInfo> {
  const info = await engine.load({
    device: settings.device,
    voice: settings.voice,
    onProgress: (loaded, total) => {
      const percent = Math.floor((100 * loaded) / total);
      status.setEngine(
        percent < 100
          ? `Downloading the voice model: ${percent}% of ${Math.round(total / 1e6)} MB (first time only)…`
          : 'Starting the voice model…',
      );
    },
    onChecking: () =>
      status.setEngine('Checking that the graphics card computes the voice correctly (first time only)…'),
  });
  status.setEngine('');
  setupNote.hidden = true;
  element('engineInfo').textContent = engineSummary(info);
  return info;
}

function engineSummary(info: EngineInfo): string {
  return `Voice ready on ${describeDevice(info)}. ${describeCpuReason(info)}`.trim();
}

function showEngineError(e: unknown): void {
  if (isAbort(e)) return;
  status.setEngine('');
  status.setError(`The voice engine failed: ${errorText(e)}`);
}

async function checkEngine(): Promise<void> {
  status.setMessage('Checking…');
  try {
    status.setMessage(engineSummary(await loadEngine()));
  } catch (e) {
    showEngineError(e);
  }
}

function changeDevice(device: DevicePreference): void {
  settings.device = device;
  void saveSetting('device', device);
  engine.stop();
  status.setEngine('');
  element('engineInfo').textContent = '';
  reader.engineChanged();
}

const openSetup = () => chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') });

// ---------- controls ----------

function showSpeed(speed: number): void {
  element('speedOut').textContent = `${speed.toFixed(2)}×`;
}

function showSettings(): void {
  fillVoiceList(select('voice'), settings.voice);
  input('speed').valueAsNumber = settings.speed;
  showSpeed(settings.speed);
  input('readCode').checked = settings.readCode;
  select('device').value = settings.device;
}

function connectControls(): void {
  button('readPage').addEventListener('click', () => void readTab('page'));
  button('readSel').addEventListener('click', () => void readTab('selection'));
  button('play').addEventListener('click', togglePlay);
  button('stop').addEventListener('click', stopReading);
  button('next').addEventListener('click', () => reader.nextParagraph());
  button('prev').addEventListener('click', () => reader.previousParagraph());

  const speed = input('speed');
  speed.addEventListener('input', () => showSpeed(speed.valueAsNumber));
  speed.addEventListener('change', () => {
    settings.speed = speed.valueAsNumber;
    void saveSetting('speed', settings.speed);
    reader.setVoice(settings);
  });
  const voice = select('voice');
  voice.addEventListener('change', () => {
    settings.voice = voice.value;
    void saveSetting('voice', settings.voice);
    reader.setVoice(settings);
  });

  const settingsButton = button('settingsBtn');
  settingsButton.addEventListener('click', () => {
    const box = element('settings');
    box.hidden = !box.hidden;
    settingsButton.ariaExpanded = String(!box.hidden);
  });
  const readCode = input('readCode');
  readCode.addEventListener('change', () => {
    settings.readCode = readCode.checked;
    void saveSetting('readCode', settings.readCode);
  });
  const device = select('device');
  device.addEventListener('change', () => changeDevice(device.value as DevicePreference));
  button('checkEngine').addEventListener('click', () => void checkEngine());
  button('openSetup').addEventListener('click', () => void openSetup());
  element('setupLink').addEventListener('click', (e) => {
    e.preventDefault();
    void openSetup();
  });
  document.addEventListener('keydown', handleKey);
}

function handleKey(e: KeyboardEvent): void {
  const inField = (e.target as Element).closest('input, select, textarea');
  if (inField || e.altKey || e.ctrlKey || e.metaKey) return;
  const actions: Record<string, () => void> = {
    ' ': togglePlay,
    ArrowRight: () => reader.nextParagraph(),
    ArrowLeft: () => reader.previousParagraph(),
  };
  const action = actions[e.key];
  if (!action) return;
  e.preventDefault();
  action();
}

// ---------- start ----------

showSettings();
showState(reader.state);
connectControls();
connectMediaKeys(reader, stopReading);
void connectSiteAccess(input('allSites'), (message) => status.setError(message));
if (await isModelDownloaded()) loadEngine().catch(showEngineError);
else setupNote.hidden = false;
await handleRequests();
