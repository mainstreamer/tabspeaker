'use strict';

// ---------- settings & state ----------

const DEFAULTS = {
  voice: 'af_heart', speed: 1.0, readCode: false,
  device: 'auto',                                // 'auto' | 'webgpu' | 'wasm'
  dtype: 'fp32',                                 // model: 'fp32' (best) | 'fp16' | 'q8'
};
const AHEAD = 2;          // chunks synthesized ahead of the one playing
// Characters per TTS request. Requests hold whole sentences: Kokoro gives each request its own
// intonation, so a sentence cut in two is pronounced as two. Kokoro silently drops phonemes past
// 510 tokens (about 400 characters of English), so only a sentence longer than this is split,
// at a clause break.
const MAX_CHUNK = 350;
const PAUSE_AFTER = { heading: 650, p: 300, quote: 300, li: 180, note: 350, caption: 350 }; // ms


const $ = (id) => document.getElementById(id);
const audio = new Audio();

let settings = { ...DEFAULTS };
let docData = null;     // { title, url, segments: [{kind, text, level}] }
let chunks = [];        // [{ seg, text, pause }]
let segFirst = [];      // segment index -> index of its first chunk
let cur = -1;           // chunk being played (or about to be)
let loaded = -1;        // chunk whose audio is in <audio>
let playing = false;    // user intent: true while reading should continue
let gen = 0;            // bumped on every jump/stop; stale async work compares against it
let words = [];         // [{ el, t0 }] for the loaded chunk
let litWord = null;
let raf = 0;
let lastUserScroll = 0;
let myWindowId = null;
let lastRequestT = 0;
const cache = new Map(); // "i|voice|speed" -> { i, ctrl, promise, url, done }

// ---------- status ----------

function setStatus(msg, kind) {
  const el = $('status');
  el.textContent = msg || '';
  el.className = 'status' + (kind === 'error' ? ' error' : '');
}

function serverError(e) {
  if (e && e.name === 'AbortError') return '';
  return `The voice engine failed: ${e && e.message || e}`;
}

function updateButtons() {
  const has = chunks.length > 0;
  $('play').textContent = playing ? '⏸' : '▶';
  $('play').setAttribute('aria-label', playing ? 'Pause' : 'Play');
  for (const id of ['prev', 'next', 'stop']) $(id).disabled = !has;
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = playing ? 'playing' : (has ? 'paused' : 'none');
}

function updateProgress() {
  const pct = chunks.length && cur >= 0 ? ((cur + 1) / chunks.length) * 100 : 0;
  $('progress').firstElementChild.style.width = pct + '%';
}

// ---------- extraction (runs in the tab) ----------

async function extractPage(mode, tabId) {
  if (tabId == null) {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = tab && tab.id;
  }
  if (tabId == null) throw new Error('No active tab.');
  await chrome.scripting.executeScript({ target: { tabId }, files: ['vendor/Readability.js', 'extract.js'] });
  const [{ result }] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (m, o) => globalThis.TABSPEAKER_extract(m, o),
    args: [mode, { readCode: settings.readCode }],
  });
  if (!result) throw new Error('Extraction returned nothing.');
  if (result.error) throw new Error(result.error);
  if (!result.segments.length) throw new Error('No readable text found on this page.');
  return result;
}

async function startReading(mode, tabId) {
  stopAll();
  warmEngine();
  setStatus(mode === 'selection' ? 'Reading selection…' : 'Finding the article…');
  try {
    load(await extractPage(mode, tabId));
    playFrom(0);
  } catch (e) {
    await showExtractError(e);
  }
}

async function showExtractError(e) {
  const msg = String(e && e.message || e);
  if (/chrome:\/\/|edge:\/\/|brave:\/\/|about:|extensions gallery|chrome-extension|devtools:/i.test(msg)) {
    setStatus("This page can't be read: browser pages, the Web Store and the built-in PDF viewer are off-limits to extensions.", 'error');
  } else if (/Cannot access|must request permission|Missing host permission/i.test(msg)) {
    // No activeTab grant: the user switched tabs or followed a link since they last asked.
    setStatus('To read this page, click the extension icon in the toolbar while on it, or press Alt+Shift+R, '
      + 'or right-click the page → Read page aloud. Chrome only lets the extension see a page you ask it to read. '
      + '(To use the panel\'s buttons on any page instead, turn on access to all sites under ⚙.)', 'error');
  } else {
    setStatus(msg, 'error');
  }
}

// ---------- chunking ----------

const sentenceSeg = new Intl.Segmenter('en', { granularity: 'sentence' });

// Words after which the segmenter's "sentence end" is usually not one: "Dr. Smith", "e.g. this".
const ABBREV = /(?:^|[\s(])(?:Mr|Mrs|Ms|Dr|Prof|Sr|Jr|St|Mt|vs|etc|e\.g|i\.e|cf|approx|No|Fig|Vol|Inc|Ltd|Co|Corp|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|[A-Z])\.$/;

function sentences(text) {
  const out = [];
  for (const { segment } of sentenceSeg.segment(text)) {
    const s = segment.trim();
    if (!s) continue;
    // Glue back false breaks: after an abbreviation, or when the next part starts in lower case.
    if (out.length && (ABBREV.test(out[out.length - 1]) || /^[a-z]/.test(s))) out[out.length - 1] += ' ' + s;
    else out.push(s);
  }
  return out;
}

// A sentence too long for one request: cut at the clause break (, ; : — –) nearest the middle of
// what still has to be cut, so the parts are similar in length; at a space only if there is none.
function splitLong(s, max) {
  if (s.length <= max) return [s];
  const parts = Math.ceil(s.length / max);
  const target = Math.round(s.length / parts);
  let best = -1, bestScore = Infinity;
  for (const m of s.matchAll(/[,;:]\s|\s[—–]\s/g)) {
    const k = m.index + m[0].length;
    if (k > max || k < 30 || s.length - k < 30) continue;
    const score = Math.abs(k - target);
    if (score < bestScore) { best = k; bestScore = score; }
  }
  if (best < 0) {
    best = s.lastIndexOf(' ', Math.min(max, target + 40));
    if (best <= 0) best = max;
  }
  return [s.slice(0, best).trim(), ...splitLong(s.slice(best).trim(), max)];
}

// A paragraph's requests: its first sentence alone (so its audio starts sooner), then whole
// sentences grouped up to `max` characters.
function splitText(text, max) {
  const pieces = sentences(text).flatMap((s) => splitLong(s, max));
  const out = [];
  let buf = '';
  for (const p of pieces) {
    if (buf && (out.length === 0 || buf.length + 1 + p.length > max)) { out.push(buf); buf = p; }
    else buf = buf ? buf + ' ' + p : p;
  }
  if (buf) out.push(buf);
  return out;
}

function load(result) {
  docData = result;
  chunks = [];
  segFirst = [];
  result.segments.forEach((s, si) => {
    segFirst.push(chunks.length);
    const parts = splitText(s.text, MAX_CHUNK);
    parts.forEach((text, k) => chunks.push({
      seg: si,
      text,
      pause: k === parts.length - 1 ? (PAUSE_AFTER[s.kind] ?? 300) : 0,
    }));
  });
  render();
  const wordCount = result.segments.reduce((n, s) => n + s.text.split(/\s+/).length, 0);
  const minutes = Math.max(1, Math.round(wordCount / (170 * settings.speed)));
  setStatus(`${result.segments.length} paragraphs · about ${minutes} min`);
  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({ title: result.title || 'TabSpeaker', artist: hostOf(result.url) });
  }
}

function hostOf(url) {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

// ---------- rendering ----------

function render() {
  const main = $('doc');
  main.replaceChildren();
  docData.segments.forEach((s, si) => {
    const tag = s.kind === 'heading' ? 'h' + Math.min(Math.max(s.level || 2, 1), 4) : (s.kind === 'li' ? 'div' : 'p');
    const el = document.createElement(tag);
    el.className = `seg seg-${s.kind}`;
    el.dataset.seg = si;
    for (let i = segFirst[si]; i < chunks.length && chunks[i].seg === si; i++) {
      if (i > segFirst[si]) el.append(' ');
      const span = document.createElement('span');
      span.className = 'chunk';
      span.dataset.i = i;
      span.textContent = chunks[i].text;
      el.append(span);
    }
    main.append(el);
  });
  main.scrollTop = 0;
}

function chunkEl(i) {
  return $('doc').querySelector(`.chunk[data-i="${i}"]`);
}

function markCurrent() {
  const main = $('doc');
  main.querySelectorAll('.chunk.current').forEach((e) => e.classList.remove('current'));
  const el = chunkEl(cur);
  if (!el) return;
  el.classList.add('current');
  const seg = chunks[cur].seg;
  main.querySelectorAll('.seg').forEach((s) => s.classList.toggle('done', +s.dataset.seg < seg));
  if (Date.now() - lastUserScroll > 5000) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
  updateProgress();
}

// Wrap each word with its (estimated) start time so it can be highlighted as it's spoken.
function attachWords(i, timestamps) {
  if (litWord) litWord.el.classList.remove('now'); // the previous chunk's last word
  words = [];
  litWord = null;
  const el = chunkEl(i);
  if (!el) return;
  const text = chunks[i].text;
  const lower = text.toLowerCase();
  const marks = [];
  let pos = 0;
  for (const t of timestamps || []) {
    const w = String(t.word || '').trim();
    if (!/[\p{L}\p{N}]/u.test(w)) continue;
    const at = lower.indexOf(w.toLowerCase(), pos);
    if (at < 0 || at - pos > 40) continue;
    marks.push({ a: at, b: at + w.length, t0: t.start_time });
    pos = at + w.length;
  }
  const frag = document.createDocumentFragment();
  let last = 0;
  for (const m of marks) {
    if (m.a > last) frag.append(text.slice(last, m.a));
    const span = document.createElement('span');
    span.className = 'w';
    span.textContent = text.slice(m.a, m.b);
    frag.append(span);
    words.push({ el: span, t0: m.t0 });
    last = m.b;
  }
  frag.append(text.slice(last));
  el.replaceChildren(frag);
}

function tick() {
  raf = 0;
  if (audio.paused) return;
  const t = audio.currentTime;
  let w = null;
  for (const x of words) { if (x.t0 <= t) w = x; else break; }
  if (w !== litWord) {
    if (litWord) litWord.el.classList.remove('now');
    if (w) w.el.classList.add('now');
    litWord = w;
  }
  raf = requestAnimationFrame(tick);
}

// ---------- synthesis ----------

function cacheKey(i) { return `${i}|${settings.voice}|${settings.speed}`; }

function synth(i) {
  const key = cacheKey(i);
  const hit = cache.get(key);
  if (hit) return hit.promise;
  const entry = { i, ctrl: new AbortController(), url: null, done: false };
  entry.promise = (async () => {
    await loadEngine();
    const res = await BrowserKokoro.synth(chunks[i].text, settings.voice, settings.speed, entry.ctrl.signal);
    entry.url = res.url;
    return res;
  })();
  entry.promise.then(
    () => { entry.done = true; },
    () => { entry.done = true; if (cache.get(key) === entry) cache.delete(key); }, // allow a retry
  );
  cache.set(key, entry);
  return entry.promise;
}

function dropEntry(key, e) {
  e.ctrl.abort();
  if (e.url) URL.revokeObjectURL(e.url);
  cache.delete(key);
}

// Keep only the chunks around the current position (and only for the current voice/speed).
function prune() {
  const suffix = `|${settings.voice}|${settings.speed}`;
  for (const [key, e] of cache) {
    if (!key.endsWith(suffix) || e.i < cur - 1 || e.i > cur + AHEAD + 1) dropEntry(key, e);
  }
}

function clearCache() {
  for (const [key, e] of cache) dropEntry(key, e);
}

// The engine synthesizes one chunk at a time, so prefetch one at a time: after a jump,
// at most one stale chunk is ahead of us.
function prefetch(k, g) {
  if (g !== gen || k >= chunks.length || k > cur + AHEAD) return;
  synth(k).then(() => prefetch(k + 1, g), () => {});
}

// ---------- playback ----------

async function playFrom(i) {
  if (i < 0 || i >= chunks.length) return;
  const g = ++gen;
  cur = i;
  loaded = -1;
  playing = true;
  audio.pause();
  markCurrent();
  updateButtons();
  prune();

  const first = synth(i);
  const entry = cache.get(cacheKey(i));
  if (entry && !entry.done) setStatus('Synthesizing…');

  let res;
  try {
    res = await first;
  } catch (e) {
    if (g !== gen) return;
    playing = false;
    updateButtons();
    setStatus(serverError(e), 'error');
    return;
  }
  if (g !== gen) return;
  prefetch(i + 1, g);

  loaded = i;
  audio.src = res.url;
  attachWords(i, res.timestamps);
  if ($('status').textContent === 'Synthesizing…' || $('status').classList.contains('error')) setStatus('');
  if (!playing) return; // paused while we were waiting
  try {
    await audio.play();
  } catch (e) {
    if (g !== gen || e.name === 'AbortError') return;
    if (e.name === 'NotAllowedError') {
      playing = false;
      updateButtons();
      setStatus('The browser blocked autoplay. Press ▶ to start.');
    } else {
      setStatus(String(e), 'error');
    }
  }
}

audio.addEventListener('playing', () => { if (!raf) raf = requestAnimationFrame(tick); });

audio.addEventListener('ended', () => {
  if (!playing) return;
  const g = gen;
  const next = cur + 1;
  if (next >= chunks.length) {
    playing = false;
    updateButtons();
    setStatus('Finished.');
    return;
  }
  setTimeout(() => { if (g === gen && playing) playFrom(next); }, chunks[cur].pause);
});

function togglePlay() {
  if (!chunks.length) { startReading('page'); return; }
  if (playing) {
    playing = false;
    audio.pause();
    updateButtons();
    return;
  }
  if (loaded === cur && audio.src && !audio.ended) {
    playing = true;
    audio.play();
    updateButtons();
  } else if (loaded === cur && audio.ended) {
    playFrom(cur + 1 < chunks.length ? cur + 1 : 0);
  } else {
    playFrom(cur < 0 ? 0 : cur);
  }
}

function stopAll() {
  gen++;
  playing = false;
  audio.pause();
  audio.removeAttribute('src');
  loaded = -1;
  clearCache();
  updateButtons();
}

function stopReading() {
  stopAll();
  cur = -1;
  $('doc').querySelectorAll('.chunk.current, .seg.done').forEach((e) => e.classList.remove('current', 'done'));
  updateProgress();
  setStatus('Stopped.');
}

function nextSeg() {
  if (cur < 0) return;
  const s = chunks[cur].seg;
  if (s + 1 < segFirst.length) playFrom(segFirst[s + 1]);
}

function prevSeg() {
  if (cur < 0) return;
  const s = chunks[cur].seg;
  const start = segFirst[s];
  const intoSeg = cur > start || (loaded === cur && audio.currentTime > 2);
  playFrom(intoSeg || s === 0 ? start : segFirst[s - 1]);
}

// ---------- voice engine (Kokoro in the browser) ----------

function engineLabel() {
  const i = BrowserKokoro.info;
  if (!i) return '';
  const where = i.device === 'webgpu' ? 'GPU (WebGPU)' : `CPU (WebAssembly, ${i.threads || 1} thread${i.threads > 1 ? 's' : ''})`;
  return `Voice ready on ${where}, ${QUALITY_NAME[i.dtype]} quality.`;
}

// Load and warm the model for the current device/quality (no-op when already done).
// Downloads it first if needed, showing progress.
let engineReady = null;
let engineKey = '';
function loadEngine() {
  const key = `${settings.device}|${settings.dtype}|${settings.voice}`;
  if (engineReady && engineKey === key) return engineReady;
  engineKey = key;
  const p = (async () => {
    const info = await BrowserKokoro.load(settings.dtype, settings.device, (ev) => {
      const pct = Math.floor((100 * ev.loaded) / ev.total);
      setStatus(pct < 100
        ? `Downloading the voice model: ${pct}% of ${Math.round(ev.total / 1e6)} MB (first time only)…`
        : 'Starting the voice model…');
    });
    await BrowserKokoro.warm(settings.voice);
    await markModelReady(settings.dtype);
    $('engineInfo').textContent = engineLabel();
    const note = $('setupNote'); // gone once an article is shown in the panel
    if (note) note.hidden = true;
    if (/Downloading|Starting|Preparing/.test($('status').textContent)) setStatus('');
    return info;
  })();
  engineReady = p;
  p.catch(() => { if (engineReady === p) { engineReady = null; engineKey = ''; } });
  return p;
}

// Start the engine early: on panel open when the model is already downloaded, and on Read
// (while the page is extracted) otherwise, so the first sentence waits only for its own synthesis.
function warmEngine(quiet) {
  if (!quiet && !BrowserKokoro.info) setStatus('Preparing the voice…');
  loadEngine().catch((e) => setStatus(serverError(e), 'error'));
}

function openSetup() {
  chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') });
}

// ---------- voices & settings ----------

const VOICE_GROUPS = [
  ['af_', 'American · female'], ['am_', 'American · male'],
  ['bf_', 'British · female'], ['bm_', 'British · male'],
];

function voiceLabel(v) {
  const name = v.slice(3);
  return name.charAt(0).toUpperCase() + name.slice(1);
}

async function loadVoices() {
  const sel = $('voice');
  const voices = BROWSER_VOICES.slice();
  const english = voices.filter((v) => /^[ab][fm]_/.test(v) && !/_v0/.test(v));
  if (!english.includes(settings.voice)) english.push(settings.voice);
  sel.replaceChildren();
  for (const [prefix, label] of VOICE_GROUPS) {
    const list = english.filter((v) => v.startsWith(prefix)).sort();
    if (!list.length) continue;
    const og = document.createElement('optgroup');
    og.label = label;
    for (const v of list) og.append(new Option(voiceLabel(v), v));
    sel.append(og);
  }
  sel.value = settings.voice;
  return true;
}

async function save(key, value) {
  settings[key] = value;
  await chrome.storage.local.set({ [key]: value });
}

// Voice/speed changed: cached audio is stale. Restart the current chunk if we're reading.
function resynth() {
  clearCache();
  if (playing && cur >= 0) playFrom(cur);
  else loaded = -1;
}

// ---------- requests from the toolbar / context menu / shortcuts ----------

function handleRequest(r) {
  if (!r || r.windowId !== myWindowId || r.t <= lastRequestT) return;
  lastRequestT = r.t;
  chrome.storage.session.remove('request');
  startReading(r.mode, r.tabId);
}

// ---------- wiring ----------

function bind() {
  const run = (mode) => startReading(mode);

  $('readPage').addEventListener('click', () => run('page'));
  $('readSel').addEventListener('click', () => run('selection'));
  $('play').addEventListener('click', togglePlay);
  $('stop').addEventListener('click', stopReading);
  $('next').addEventListener('click', nextSeg);
  $('prev').addEventListener('click', prevSeg);

  $('speed').addEventListener('input', () => { $('speedOut').textContent = (+$('speed').value).toFixed(2) + '×'; });
  $('speed').addEventListener('change', async () => { await save('speed', +$('speed').value); resynth(); });
  $('voice').addEventListener('change', async () => { await save('voice', $('voice').value); resynth(); });

  $('settingsBtn').addEventListener('click', () => {
    const box = $('settings');
    box.hidden = !box.hidden;
    $('settingsBtn').setAttribute('aria-expanded', String(!box.hidden));
  });
  $('readCode').addEventListener('change', () => save('readCode', $('readCode').checked));
  const ALL_SITES = { origins: ['<all_urls>'] };
  $('allSites').addEventListener('change', async () => {
    const box = $('allSites');
    try {
      if (box.checked) box.checked = await chrome.permissions.request(ALL_SITES);
      else await chrome.permissions.remove(ALL_SITES);
    } catch (e) { setStatus(String(e && e.message || e), 'error'); }
    box.checked = await chrome.permissions.contains(ALL_SITES);
  });
  chrome.permissions.contains(ALL_SITES).then((on) => { $('allSites').checked = on; });
  const engineChanged = () => {
    BrowserKokoro.stop();
    engineReady = null;
    $('engineInfo').textContent = '';
    resynth();
  };
  $('openSetup').addEventListener('click', openSetup);
  $('setupLink').addEventListener('click', (e) => { e.preventDefault(); openSetup(); });
  $('device').addEventListener('change', async () => { await save('device', $('device').value); engineChanged(); });
  $('dtype').addEventListener('change', async () => { await save('dtype', $('dtype').value); engineChanged(); });
  $('checkServer').addEventListener('click', async () => {
    setStatus('Checking…');
    try {
      await loadEngine();
      setStatus(engineLabel());
    } catch (e) { setStatus(serverError(e), 'error'); }
  });

  $('doc').addEventListener('click', (e) => {
    const c = e.target.closest('.chunk');
    if (!c || !getSelection().isCollapsed) return; // let the user select text without jumping
    playFrom(+c.dataset.i);
  });
  const main = $('doc');
  for (const ev of ['wheel', 'touchmove']) main.addEventListener(ev, () => { lastUserScroll = Date.now(); }, { passive: true });

  document.addEventListener('keydown', (e) => {
    if (e.target.closest('input, select, textarea') || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === ' ') { e.preventDefault(); togglePlay(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); nextSeg(); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); prevSeg(); }
  });

  if ('mediaSession' in navigator) {
    navigator.mediaSession.setActionHandler('play', () => { if (!playing) togglePlay(); });
    navigator.mediaSession.setActionHandler('pause', () => { if (playing) togglePlay(); });
    navigator.mediaSession.setActionHandler('nexttrack', nextSeg);
    navigator.mediaSession.setActionHandler('previoustrack', prevSeg);
    navigator.mediaSession.setActionHandler('stop', stopReading);
  }
}

async function init() {
  settings = { ...DEFAULTS, ...(await chrome.storage.local.get(DEFAULTS)) };
  $('speed').value = settings.speed;
  $('speedOut').textContent = (+settings.speed).toFixed(2) + '×';
  $('readCode').checked = settings.readCode;
  $('device').value = settings.device;
  $('dtype').value = settings.dtype;
  bind();
  updateButtons();
  // Model already downloaded (by the setup page or an earlier read): load it now, quietly.
  if (await modelReady(settings.dtype)) warmEngine(true);
  else $('setupNote').hidden = false;

  myWindowId = (await chrome.windows.getCurrent()).id;
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'session' && changes.request && changes.request.newValue) handleRequest(changes.request.newValue);
  });
  const voicesOk = loadVoices();
  const { request } = await chrome.storage.session.get('request');
  if (request && Date.now() - request.t < 15000) handleRequest(request);
  await voicesOk;
}

init();
