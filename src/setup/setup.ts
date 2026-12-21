// The setup page, opened after install: downloads the voice model, warms it up and tests it, so that
// the first "Read page" only waits for its own sentence.
import { button, element, select } from '../shared/dom.ts';
import { EngineClient, isAbort } from '../shared/engine-client.ts';
import type { Clip, DevicePreference, EngineInfo } from '../shared/engine-protocol.ts';
import { describeCpuReason, describeDevice, errorText } from '../shared/engine-text.ts';
import { isModelDownloaded, MODEL_MB } from '../shared/model-storage.ts';
import { loadSettings, saveSetting } from '../shared/settings.ts';
import { wavUrl } from '../shared/wav.ts';

const SAMPLE = 'Hello! This voice runs entirely on your computer. Open any article and press Read page.';
const COMFORTABLE_SPEED = 1.3; // times real time; below this, playback may have to wait

const settings = await loadSettings();
const engine = new EngineClient();
const player = new Audio();

async function prepare(): Promise<void> {
  engine.stop();
  for (const id of ['sample', 'retry', 'result']) element(id).hidden = true;
  showDone(false);
  showProgress(0);
  showState(
    (await isModelDownloaded())
      ? 'The model is already downloaded. Loading it…'
      : `Downloading the voice model (${MODEL_MB} MB)…`,
  );
  try {
    const info = await engine.load({
      device: settings.device,
      voice: settings.voice,
      recheckGpu: true,
      onProgress: (loaded, total) => {
        showProgress((loaded / total) * 0.9);
        showState(`Downloading the voice model: ${megabytes(loaded)} of ${megabytes(total)} MB…`);
      },
      onChecking: () => {
        showProgress(0.91);
        showState('Checking that your graphics card computes the voice correctly…');
      },
    });
    showProgress(0.95);
    showState('Testing the voice…');
    showReady(info, await engine.synth({ text: SAMPLE, voice: settings.voice, speed: 1 }));
  } catch (e) {
    if (isAbort(e)) return; // started again with another setting
    showState(`Setup failed: ${errorText(e)}`, true);
    button('retry').hidden = false;
  }
}

function showReady(info: EngineInfo, sample: Clip): void {
  URL.revokeObjectURL(player.src);
  player.src = wavUrl(sample.samples, sample.rate);
  showProgress(1);
  showState('Ready.');
  showDone(true);
  button('sample').hidden = false;
  element('result').hidden = false;
  element('result').textContent = `${describeSpeed(info, sample)} ${describeCpuReason(info)}`.trim();
}

function describeSpeed(info: EngineInfo, sample: Clip): string {
  const speed = sample.duration / sample.computeTime;
  const where = `Runs on ${describeDevice(info)}`;
  if (speed >= COMFORTABLE_SPEED) {
    return `${where} and speaks about ${speed.toFixed(1)}× faster than real time.`;
  }
  return `${where} at about ${speed.toFixed(1)}× real time: playback may pause between sentences on this computer.`;
}

const megabytes = (bytes: number) => Math.round(bytes / 1e6);

function showState(text: string, isError = false): void {
  element('state').textContent = text;
  element('state').classList.toggle('error', isError);
}

function showProgress(fraction: number): void {
  element('bar').style.width = `${Math.round(Math.min(1, fraction) * 100)}%`;
}

/** The big "all set" box at the top. The tab's title shows it from other tabs too. */
function showDone(done: boolean): void {
  element('done').hidden = !done;
  document.title = done ? '✓ TabSpeaker is ready' : 'Set up TabSpeaker';
  if (done) element('done').scrollIntoView({ block: 'start', behavior: 'smooth' });
}

async function closeTab(): Promise<void> {
  const tab = await chrome.tabs.getCurrent();
  if (tab?.id === undefined) window.close();
  else await chrome.tabs.remove(tab.id);
}

const device = select('device');
device.value = settings.device;
device.addEventListener('change', () => {
  settings.device = device.value as DevicePreference;
  void saveSetting('device', settings.device);
  void prepare();
});
button('retry').addEventListener('click', () => void prepare());
for (const id of ['sample', 'sample2']) button(id).addEventListener('click', () => void player.play());
button('closeTab').addEventListener('click', () => void closeTab());
element('fullModelNote').hidden = location.hash !== '#full-model';
await prepare();
