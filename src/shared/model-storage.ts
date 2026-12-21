// What the extension remembers about the downloaded model and the tested GPUs.
import type { GpuChecks } from './engine-protocol.ts';

export const MODEL_MB = 326;

const MODEL = 'fp32';
const CACHE = 'transformers-cache'; // where Transformers.js keeps downloads
const RETIRED_FILES = ['model_fp16.onnx', 'model_quantized.onnx'];

interface Stored {
  modelsReady?: Record<string, boolean>;
  gpuChecks?: GpuChecks;
  /** Model size chosen in version 1.0.0, which offered three. */
  dtype?: string;
}

const read = (key: keyof Stored): Promise<Stored> => chrome.storage.local.get(key);

/** Has the model been downloaded, so that it loads from the browser cache in a few seconds? */
export async function isModelDownloaded(): Promise<boolean> {
  return !!(await read('modelsReady')).modelsReady?.[MODEL];
}

export async function markModelDownloaded(): Promise<void> {
  await chrome.storage.local.set({ modelsReady: { [MODEL]: true } });
}

export async function loadGpuChecks(): Promise<GpuChecks> {
  return (await read('gpuChecks')).gpuChecks ?? {};
}

export async function addGpuChecks(checks: GpuChecks): Promise<void> {
  await chrome.storage.local.set({ gpuChecks: { ...(await loadGpuChecks()), ...checks } });
}

/**
 * Version 1.0.0 also offered two smaller models. Forgets that choice and frees their space.
 * Returns true if the user was on one of them and still has to download the full model.
 */
export async function retireSmallModels(): Promise<boolean> {
  const { dtype } = await read('dtype');
  const wasUsingSmallModel = dtype !== undefined && dtype !== MODEL;
  await chrome.storage.local.remove('dtype');

  const cache = await caches.open(CACHE);
  for (const { url } of await cache.keys()) {
    if (RETIRED_FILES.some((file) => url.endsWith(`/${file}`))) await cache.delete(url);
  }
  return wasUsingSmallModel && !(await isModelDownloaded());
}
