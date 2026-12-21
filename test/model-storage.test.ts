import { expect, it, vi } from 'vitest';
import { retireSmallModels } from '../src/shared/model-storage.ts';
import { fakeStorage } from './helpers.ts';

const HUB = 'https://huggingface.co/onnx-community/Kokoro-82M-v1.0-ONNX/resolve/main/onnx/';

function setUp(stored: Record<string, unknown>) {
  const files = new Set(['model.onnx', 'model_fp16.onnx', 'model_quantized.onnx'].map((f) => HUB + f));
  const cache = {
    keys: async () => [...files].map((url) => ({ url })),
    delete: async (url: string) => files.delete(url),
  };
  const local = fakeStorage(stored);
  vi.stubGlobal('caches', { open: async () => cache });
  vi.stubGlobal('chrome', { storage: { local } });
  return { files, local };
}

it('frees the small models and asks for the full one if it is missing', async () => {
  const { files, local } = setUp({ dtype: 'fp16', modelsReady: { fp16: true } });
  expect(await retireSmallModels()).toBe(true);
  expect([...files]).toEqual([`${HUB}model.onnx`]);
  expect(local.data).not.toHaveProperty('dtype');
  expect(await retireSmallModels()).toBe(false); // only once
});

it('asks for nothing if the full model is there', async () => {
  setUp({ dtype: 'q8', modelsReady: { fp32: true } });
  expect(await retireSmallModels()).toBe(false);
});
