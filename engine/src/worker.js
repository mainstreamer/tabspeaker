// Runs Kokoro inside the browser (a Web Worker owned by the panel), so no server is needed.
// Built by `make engine` into extension/vendor/kokoro/worker.js, next to the ONNX runtime files.
//
// Messages in:  { type: 'load', dtype, device }      -> 'progress'*, then 'ready' | 'error'
//               { type: 'synth', id, text, voice, speed } -> 'audio' | 'error' (jobs run one at a time)
//               { type: 'cancel', id }               drops a job that hasn't started yet
import { KokoroTTS } from 'kokoro-js';
import { env } from '@huggingface/transformers';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const here = new URL('./', import.meta.url).href;
env.backends.onnx.wasm.wasmPaths = here;   // the runtime ships with the extension; nothing from a CDN
env.allowLocalModels = false;              // the model itself is downloaded from Hugging Face once, then cached
env.useBrowserCache = true;
// More CPU threads than ONNX's default of 4 (needs the panel to be cross-origin isolated, see manifest).
if (self.crossOriginIsolated) {
  env.backends.onnx.wasm.numThreads = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 2));
}

let tts = null;
let loading = null;
let loadedAs = '';
const queue = [];
let busy = false;

// A real GPU adapter. Browsers without GPU access offer a software one (SwiftShader), which is
// far slower than the CPU path, so it doesn't count.
async function gpuAvailable() {
  try {
    const a = navigator.gpu && await navigator.gpu.requestAdapter({ powerPreference: 'high-performance' });
    if (!a) return false;
    const i = a.info || {};
    return !(a.isFallbackAdapter || i.isFallbackAdapter || /swiftshader/i.test(`${i.architecture} ${i.description}`));
  } catch { return false; }
}

async function load({ dtype, device }) {
  const want = device === 'auto' ? ((await gpuAvailable()) ? 'webgpu' : 'wasm') : device;
  if (device === 'webgpu' && !(await gpuAvailable())) throw new Error('No usable GPU: this browser offers no WebGPU, or only a software one. Choose CPU or Automatic.');
  const key = `${want}|${dtype}`;
  if (tts && loadedAs === key) return { device: want, dtype };
  tts = null;
  const files = new Map();
  tts = await KokoroTTS.from_pretrained(MODEL, {
    dtype,
    device: want,
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files.set(p.file, [p.loaded, p.total]);
      let a = 0, b = 0;
      for (const [l, t] of files.values()) { a += l; b += t; }
      postMessage({ type: 'progress', loaded: a, total: b });
    },
  });
  loadedAs = key;
  return { device: want, dtype, threads: env.backends.onnx.wasm.numThreads, isolated: self.crossOriginIsolated };
}

// Speech start/end inside the clip (Kokoro pads with silence), for estimating word timings.
function speechSpan(samples, rate) {
  const th = 0.01;
  let a = 0, b = samples.length - 1;
  while (a < b && Math.abs(samples[a]) < th) a++;
  while (b > a && Math.abs(samples[b]) < th) b--;
  return [a / rate, b / rate];
}

async function pump() {
  if (busy) return;
  busy = true;
  while (queue.length) {
    const job = queue.shift();
    try {
      const t0 = performance.now();
      const out = await tts.generate(job.text, { voice: job.voice, speed: job.speed });
      const [start, end] = speechSpan(out.audio, out.sampling_rate);
      const wav = out.toBlob();
      postMessage({ type: 'audio', id: job.id, wav, start, end,
        duration: out.audio.length / out.sampling_rate, ms: performance.now() - t0 });
    } catch (e) {
      postMessage({ type: 'error', id: job.id, message: String(e && e.message || e) });
    }
  }
  busy = false;
}

self.onmessage = async ({ data: m }) => {
  if (m.type === 'load') {
    loading = load(m).then(
      (info) => { postMessage({ type: 'ready', ...info }); },
      (e) => { postMessage({ type: 'error', message: String(e && e.message || e) }); throw e; },
    );
  } else if (m.type === 'synth') {
    try { await loading; } catch (e) {
      postMessage({ type: 'error', id: m.id, message: 'The voice model did not load: ' + String(e && e.message || e) });
      return;
    }
    queue.push(m);
    pump();
  } else if (m.type === 'cancel') {
    const k = queue.findIndex((j) => j.id === m.id);
    if (k >= 0) queue.splice(k, 1);
  }
};
