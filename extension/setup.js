'use strict';
// Setup page, opened once after install: downloads the voice model, warms it up and tests it,
// so the first "Read page" only waits for its own sentence. Choices are saved for the panel.

const $ = (id) => document.getElementById(id);
const SAMPLE = 'Hello! This voice runs entirely on your computer. Open any article and press Read page.';
const settings = { dtype: 'fp32', device: 'auto', voice: 'af_heart' };
let run = 0;
let sampleUrl = null;
const player = new Audio();

function state(msg, error) {
  $('state').textContent = msg;
  $('state').className = error ? 'error' : '';
}
function bar(frac) { $('bar').style.width = `${Math.round(Math.min(1, frac) * 100)}%`; }

async function prepare() {
  const me = ++run;
  $('sample').hidden = true;
  $('retry').hidden = true;
  showDone(false);
  $('result').hidden = true;
  bar(0);
  const cached = await modelReady(settings.dtype);
  state(cached ? 'The model is already downloaded. Loading it…' : `Downloading the voice model (${MODEL_MB[settings.dtype]} MB)…`);
  try {
    const info = await BrowserKokoro.load(settings.dtype, settings.device, (p) => {
      if (me !== run) return;
      bar(p.loaded / p.total * 0.9);
      state(`Downloading the voice model: ${Math.round(p.loaded / 1e6)} of ${Math.round(p.total / 1e6)} MB…`);
    });
    if (me !== run) return;
    bar(0.93);
    state('Warming up and testing the voice…');
    await BrowserKokoro.warm(settings.voice);
    const r = await BrowserKokoro.synth(SAMPLE, settings.voice, 1, null);
    if (me !== run) { URL.revokeObjectURL(r.url); return; }
    await markModelReady(settings.dtype);
    if (sampleUrl) URL.revokeObjectURL(sampleUrl);
    sampleUrl = r.url;
    bar(1);
    const where = info.device === 'webgpu' ? 'your graphics card (WebGPU)' : `the CPU (${info.threads || 1} thread${info.threads > 1 ? 's' : ''})`;
    const factor = r.duration / (r.ms / 1000);
    state('Ready.');
    showDone(true);
    $('result').textContent = factor >= 1.3
      ? `Runs on ${where} and speaks about ${factor.toFixed(1)}× faster than real time.`
      : `Runs on ${where} at about ${factor.toFixed(1)}× real time: playback may pause between sentences on this computer.`;
    $('result').hidden = false;
    $('sample').hidden = false;
  } catch (e) {
    if (me !== run) return;
    state(`Setup failed: ${e && e.message || e}`, true);
    $('retry').hidden = false;
  }
}

// The big "all set" box at the top, and the tab title, so it shows even from another tab.
function showDone(on) {
  $('done').hidden = !on;
  document.title = on ? '✓ TabSpeaker is ready' : 'Set up TabSpeaker';
  if (on) $('done').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function closeTab() {
  const tab = await chrome.tabs.getCurrent();
  if (tab) chrome.tabs.remove(tab.id); else window.close();
}

async function save(key, value) {
  settings[key] = value;
  await chrome.storage.local.set({ [key]: value });
  BrowserKokoro.stop();
  prepare();
}

async function init() {
  Object.assign(settings, await chrome.storage.local.get(settings));
  for (const r of document.querySelectorAll('input[name="dtype"]')) {
    r.checked = r.value === settings.dtype;
    r.addEventListener('change', () => { if (r.checked) save('dtype', r.value); });
  }
  $('device').value = settings.device;
  $('device').addEventListener('change', () => save('device', $('device').value));
  $('retry').addEventListener('click', () => { BrowserKokoro.stop(); prepare(); });
  const playSample = () => { player.src = sampleUrl; player.play(); };
  $('sample').addEventListener('click', playSample);
  $('sample2').addEventListener('click', playSample);
  $('closeTab').addEventListener('click', closeTab);
  prepare();
}

init();
