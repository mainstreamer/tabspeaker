// The voice engine: runs Kokoro in a web worker, so no server is needed. The messages are described
// in shared/engine-protocol.ts. Built into extension/vendor/kokoro/, next to the ONNX runtime.
import type { GenerateOptions, KokoroTTS } from 'kokoro-js';
import type {
  Clip,
  EngineEvent,
  EngineRequest,
  LoadRequest,
  SynthRequest,
} from '../shared/engine-protocol.ts';
import { errorText } from '../shared/engine-text.ts';
import { loadVoice } from './load-voice.ts';
import { trimSilence } from './trim-silence.ts';

let tts: KokoroTTS | null = null;
let queue: SynthRequest[] = [];
let busy = false;

const send = (event: EngineEvent, transfer: Transferable[] = []) => self.postMessage(event, { transfer });

self.onmessage = ({ data }: MessageEvent<EngineRequest>) => {
  switch (data.type) {
    case 'load':
      void load(data);
      break;
    case 'synth':
      queue.push(data);
      void workOffQueue();
      break;
    case 'cancel':
      queue = queue.filter((job) => job.id !== data.id);
      break;
  }
};

async function load(request: LoadRequest): Promise<void> {
  try {
    const voice = await loadVoice(request, {
      onProgress: (loaded, total) => send({ type: 'progress', loaded, total }),
      onChecking: () => send({ type: 'checking' }),
    });
    tts = voice.tts;
    send({ type: 'ready', info: voice.info, newGpuChecks: voice.newGpuChecks });
  } catch (e) {
    send({ type: 'load-failed', message: errorText(e) });
  }
}

/** Synthesizes one text at a time: the model can't do more, and later ones can still be cancelled. */
async function workOffQueue(): Promise<void> {
  if (busy) return;
  busy = true;
  for (let job = queue.shift(); job; job = queue.shift()) {
    try {
      const clip = await synthesize(job);
      send({ type: 'clip', id: job.id, clip }, [clip.samples.buffer]);
    } catch (e) {
      send({ type: 'synth-failed', id: job.id, message: errorText(e) });
    }
  }
  busy = false;
}

async function synthesize({ text, voice, speed }: SynthRequest): Promise<Clip> {
  if (!tts) throw new Error('The voice model is not loaded');
  const start = performance.now();
  const out = await tts.generate(text, { voice: voice as GenerateOptions['voice'], speed });
  const rate = out.sampling_rate;
  const trimmed = trimSilence(out.audio, rate);
  return {
    ...trimmed,
    rate,
    duration: trimmed.samples.length / rate,
    computeTime: (performance.now() - start) / 1000,
  };
}
