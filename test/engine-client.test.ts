import { beforeEach, expect, it, vi } from 'vitest';
import { EngineClient, isAbort } from '../src/shared/engine-client.ts';
import type { EngineEvent, EngineRequest } from '../src/shared/engine-protocol.ts';
import { clipOf, fakeStorage, settle } from './helpers.ts';

class FakeWorker {
  static all: FakeWorker[] = [];
  onmessage: ((e: { data: EngineEvent }) => void) | null = null;
  onerror: ((e: { message: string }) => void) | null = null;
  sent: EngineRequest[] = [];
  terminate = vi.fn();
  constructor() {
    FakeWorker.all.push(this);
  }
  postMessage(message: EngineRequest) {
    this.sent.push(message);
  }
  emit(data: EngineEvent) {
    this.onmessage?.({ data });
  }
}

const OPTIONS = { device: 'auto', voice: 'af_heart' } as const;
const INFO = { device: 'webgpu', threads: 1, cpuReason: null } as const;

let storage: ReturnType<typeof fakeStorage>;
let engine: EngineClient;
const worker = () => FakeWorker.all.at(-1)!;

beforeEach(() => {
  FakeWorker.all = [];
  storage = fakeStorage();
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('chrome', { storage: { local: storage } });
  engine = new EngineClient();
});

async function load() {
  const loading = engine.load(OPTIONS);
  await settle();
  worker().emit({ type: 'ready', info: INFO, newGpuChecks: { gpu: 'ok' } });
  await settle();
  worker().emit({ type: 'clip', id: 1, clip: clipOf(1) }); // the warm-up
  return loading;
}

it('loads once and remembers the download and the GPU check', async () => {
  expect(await load()).toEqual(INFO);
  await engine.load(OPTIONS);
  expect(FakeWorker.all).toHaveLength(1);
  expect(storage.data).toEqual({ modelsReady: { fp32: true }, gpuChecks: { gpu: 'ok' } });
});

it('fails when the worker cannot start, instead of waiting forever, and can then retry', async () => {
  const loading = engine.load(OPTIONS);
  worker().onerror!({ message: '' });
  await expect(loading).rejects.toThrow('could not start');
  expect(await load()).toEqual(INFO);
});

it('fails everything that is waiting when stopped', async () => {
  await load();
  const clip = engine.synth({ text: 'x', voice: 'v', speed: 1 });
  engine.stop();
  await expect(clip).rejects.toSatisfy(isAbort);
  expect(worker().terminate).toHaveBeenCalled();
  const loading = engine.load(OPTIONS);
  engine.stop();
  await expect(loading).rejects.toSatisfy(isAbort);
});

it('cancels a request', async () => {
  await load();
  const controller = new AbortController();
  const clip = engine.synth({ text: 'x', voice: 'v', speed: 1 }, controller.signal);
  controller.abort();
  await expect(clip).rejects.toSatisfy(isAbort);
  expect(worker().sent.at(-1)).toEqual({ type: 'cancel', id: 2 });
});
