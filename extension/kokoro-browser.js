// Kokoro running in the browser: talks to vendor/kokoro/worker.js (kokoro-js on WebGPU or WebAssembly).
// The model (~90-330 MB depending on quality) is downloaded from Hugging Face on first use and cached.

const BROWSER_VOICES = [
  'af_heart', 'af_alloy', 'af_aoede', 'af_bella', 'af_jessica', 'af_kore', 'af_nicole', 'af_nova',
  'af_river', 'af_sarah', 'af_sky', 'am_adam', 'am_echo', 'am_eric', 'am_fenrir', 'am_liam',
  'am_michael', 'am_onyx', 'am_puck', 'am_santa', 'bf_alice', 'bf_emma', 'bf_isabella', 'bf_lily',
  'bm_daniel', 'bm_fable', 'bm_george', 'bm_lewis',
];

const MODEL_MB = { fp32: 326, fp16: 163, q8: 92 };
const QUALITY_NAME = { fp32: 'best', fp16: 'good', q8: 'compact' };

// Which model sizes have been downloaded (and so load from the browser cache in ~1-2 s).
async function modelReady(dtype) {
  const { modelsReady = {} } = await chrome.storage.local.get('modelsReady');
  return !!modelsReady[dtype];
}
async function markModelReady(dtype) {
  const { modelsReady = {} } = await chrome.storage.local.get('modelsReady');
  if (!modelsReady[dtype]) await chrome.storage.local.set({ modelsReady: { ...modelsReady, [dtype]: true } });
}

const BrowserKokoro = (() => {
  let worker = null;
  let key = '';
  let ready = null;          // Promise<info> for the model being loaded / loaded
  let info = null;
  let onProgress = null;
  let nextId = 1;
  const jobs = new Map();    // id -> { resolve, reject }

  function stop() {
    if (worker) worker.terminate();
    worker = null; key = ''; ready = null; info = null;
    for (const j of jobs.values()) j.reject(new Error('Engine restarted'));
    jobs.clear();
  }

  function start() {
    worker = new Worker('vendor/kokoro/worker.js', { type: 'module' });
    worker.onmessage = ({ data: m }) => {
      if (m.type === 'progress') { if (onProgress) onProgress(m); return; }
      if (m.id && jobs.has(m.id)) {
        const j = jobs.get(m.id);
        jobs.delete(m.id);
        if (m.type === 'audio') j.resolve(m); else j.reject(new Error(m.message));
      }
    };
    worker.onerror = (e) => { for (const j of jobs.values()) j.reject(new Error(e.message || 'Engine crashed')); jobs.clear(); };
  }

  // Load (or reuse) the model for this device/quality. Resolves with { device, dtype, threads }.
  function load(dtype, device, progress) {
    onProgress = progress || null;
    const k = `${device}|${dtype}`;
    if (ready && key === k) return ready;
    stop();
    start();
    key = k;
    const w = worker;
    ready = new Promise((resolve, reject) => {
      const onMsg = ({ data: m }) => {
        if (m.id) return;
        if (m.type === 'ready') { w.removeEventListener('message', onMsg); info = m; resolve(m); }
        else if (m.type === 'error') { w.removeEventListener('message', onMsg); reject(new Error(m.message)); }
      };
      w.addEventListener('message', onMsg);
      w.postMessage({ type: 'load', dtype, device });
    });
    ready.catch(() => { if (worker === w) { stop(); } });
    return ready;
  }

  // Synthesize one chunk. Returns { url, timestamps } (timestamps are estimated per word).
  async function synth(text, voice, speed, signal) {
    if (!ready) throw new Error('The in-browser engine is not loaded');
    await ready;
    const id = nextId++;
    const p = new Promise((resolve, reject) => jobs.set(id, { resolve, reject }));
    const w = worker;
    w.postMessage({ type: 'synth', id, text, voice, speed });
    if (signal) signal.addEventListener('abort', () => {
      w.postMessage({ type: 'cancel', id });   // drops it if it hasn't started
      const j = jobs.get(id);
      if (j) { jobs.delete(id); j.reject(new DOMException('Aborted', 'AbortError')); }
    }, { once: true });
    const r = await p;
    return { url: URL.createObjectURL(r.wav), timestamps: estimateWordTimes(text, r.start, r.end), ms: r.ms, duration: r.duration };
  }

  // Run one tiny sentence: the first inference compiles/initialises the runtime (slow, especially
  // on GPU) and fetches the voice. Afterwards a real sentence costs only its own processing time.
  async function warm(voice) {
    const r = await synth('Ready.', voice, 1, null);
    URL.revokeObjectURL(r.url);
  }

  return { load, synth, warm, stop, get info() { return info; }, get loading() { return !!ready && !info; } };
})();

// kokoro-js doesn't report word timings, so spread the spoken span over the words by their
// length, with extra time for the pauses after punctuation. Close enough to follow along.
function estimateWordTimes(text, start, end) {
  const toks = [...text.matchAll(/\S+/g)].map((m) => m[0]);
  const weight = (t) => {
    const letters = (t.match(/[\p{L}]/gu) || []).length;
    const digits = (t.match(/\p{N}/gu) || []).length;
    let w = 1.2 + letters + digits * 2.5;
    if (/[.!?…]["'”’)]*$/.test(t)) w += 6;
    else if (/[,;:—–]["'”’)]*$/.test(t)) w += 3;
    return w;
  };
  const ws = toks.map(weight);
  const total = ws.reduce((a, b) => a + b, 0) || 1;
  const span = Math.max(0, end - start);
  let acc = 0;
  return toks.map((t, k) => {
    const at = start + span * (acc / total);
    acc += ws[k];
    return { word: t.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, ''), start_time: at };
  });
}
