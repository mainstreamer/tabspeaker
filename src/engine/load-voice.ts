// Loads the voice model on the GPU if it can be trusted there, otherwise on the CPU.
import { env } from '@huggingface/transformers';
import { KokoroTTS } from 'kokoro-js';
import type { CpuReason, Device, EngineInfo, GpuChecks, LoadRequest } from '../shared/engine-protocol.ts';
import { identifyGpu, speaksCorrectly } from './gpu.ts';

const MODEL = 'onnx-community/Kokoro-82M-v1.0-ONNX';
const MAX_THREADS = 8;

const wasm = env.backends.onnx.wasm!;
wasm.wasmPaths = new URL('./', import.meta.url).href; // the runtime ships with the extension
env.allowLocalModels = false; // the model is downloaded from Hugging Face once, then cached
env.useBrowserCache = true;
// More CPU threads than ONNX's default of 4 (needs the page to be cross-origin isolated, see the
// manifest). One processor is left for the page and the audio. On a 6-core CPU where Chrome reports
// 6 processors, 5 threads were as fast as 6 and about 10% faster than 4.
if (self.crossOriginIsolated) {
  wasm.numThreads = Math.max(1, Math.min(MAX_THREADS, navigator.hardwareConcurrency - 1));
}

export interface LoadEvents {
  onProgress(loaded: number, total: number): void;
  onChecking(): void;
}

export interface LoadedVoice {
  tts: KokoroTTS;
  info: EngineInfo;
  /** Self-test results to remember. */
  newGpuChecks: GpuChecks;
}

export async function loadVoice(request: LoadRequest, events: LoadEvents): Promise<LoadedVoice> {
  const newGpuChecks: GpuChecks = {};
  const onCpu = async (reason: CpuReason | null): Promise<LoadedVoice> => ({
    tts: await loadModel('wasm', events),
    info: engineInfo('wasm', reason),
    newGpuChecks,
  });

  if (request.device === 'wasm') return onCpu(null);
  const gpu = await identifyGpu();
  if (!gpu) return onCpu(request.device === 'webgpu' ? 'no-gpu' : null);
  const known = request.gpuChecks[gpu];
  if (known === 'bad' && !request.recheck) return onCpu('gpu-wrong');

  let tts: KokoroTTS | null = null;
  try {
    tts = await loadModel('webgpu', events);
    if (known !== 'ok') {
      events.onChecking();
      newGpuChecks[gpu] = (await speaksCorrectly(tts)) ? 'ok' : 'bad';
    }
  } catch (e) {
    // Not remembered: it can be temporary, e.g. too little free graphics memory or no network.
    console.warn('TabSpeaker: the GPU failed, using the CPU.', e);
    await release(tts);
    return onCpu('gpu-failed');
  }
  if (newGpuChecks[gpu] === 'bad') {
    await release(tts);
    return onCpu('gpu-wrong');
  }
  return { tts, info: engineInfo('webgpu', null), newGpuChecks };
}

function engineInfo(device: Device, cpuReason: CpuReason | null): EngineInfo {
  return { device, threads: wasm.numThreads ?? 1, cpuReason };
}

function loadModel(device: Device, { onProgress }: LoadEvents): Promise<KokoroTTS> {
  const files = new Map<string, { loaded: number; total: number }>();
  return KokoroTTS.from_pretrained(MODEL, {
    dtype: 'fp32', // the smaller variants are no faster on the CPU, and wrong on some GPUs
    device,
    progress_callback: (p) => {
      if (p.status !== 'progress' || !p.total) return;
      files.set(p.file, p);
      let loaded = 0;
      let total = 0;
      for (const file of files.values()) {
        loaded += file.loaded;
        total += file.total;
      }
      onProgress(loaded, total);
    },
  });
}

async function release(tts: KokoroTTS | null): Promise<void> {
  try {
    await tts?.model.dispose();
  } catch {
    // The GPU may be gone; there is nothing to free then.
  }
}
