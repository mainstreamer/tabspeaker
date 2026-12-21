// A page's side of the voice engine: starts the worker, loads the model and synthesizes text.
import type {
  Clip,
  DevicePreference,
  EngineEvent,
  EngineInfo,
  EngineRequest,
  SynthRequest,
} from './engine-protocol.ts';
import { addGpuChecks, loadGpuChecks, markModelDownloaded } from './model-storage.ts';

const WORKER = 'vendor/kokoro/worker.js';

export interface LoadOptions {
  device: DevicePreference;
  /** Voice used for the warm-up; its data is downloaded along the way. */
  voice: string;
  recheckGpu?: boolean;
  onProgress?: (loaded: number, total: number) => void;
  /** The GPU self-test has started. */
  onChecking?: () => void;
}

interface Pending<T> {
  resolve(value: T): void;
  reject(error: Error): void;
}

export const isAbort = (e: unknown): boolean => e instanceof Error && e.name === 'AbortError';
const aborted = (why: string): Error => new DOMException(why, 'AbortError');

/** One run of the worker. After an error or stop() it is finished, and a new one is needed. */
class WorkerSession {
  private readonly worker = new Worker(WORKER, { type: 'module' });
  private readonly jobs = new Map<number, Pending<Clip>>();
  private loading: Pending<EngineInfo> | null = null;
  private failure: Error | null = null;
  private nextId = 1;

  constructor(private readonly options: LoadOptions) {
    this.worker.onmessage = ({ data }: MessageEvent<EngineEvent>) => this.receive(data);
    // Also fires when the script itself can't be loaded; without this, load() would wait forever.
    this.worker.onerror = (e) => this.end(new Error(e.message || 'The engine could not start'));
  }

  async load(): Promise<EngineInfo> {
    const gpuChecks = await loadGpuChecks();
    const { device, voice, recheckGpu = false } = this.options;
    const info = await new Promise<EngineInfo>((resolve, reject) => {
      if (this.failure) return reject(this.failure);
      this.loading = { resolve, reject };
      this.send({ type: 'load', device, gpuChecks, recheck: recheckGpu });
    });
    // The first inference prepares the runtime, which is slow. Do it now, with one short word.
    await this.synth({ text: 'Ready.', voice, speed: 1 });
    await markModelDownloaded();
    return info;
  }

  synth(request: Omit<SynthRequest, 'type' | 'id'>, signal?: AbortSignal): Promise<Clip> {
    return new Promise((resolve, reject) => {
      if (this.failure) return reject(this.failure);
      if (signal?.aborted) return reject(aborted('Cancelled'));
      const id = this.nextId++;
      this.jobs.set(id, { resolve, reject });
      this.send({ type: 'synth', id, ...request });
      signal?.addEventListener('abort', () => this.cancel(id), { once: true });
    });
  }

  /** Stops the worker. Everything still waiting for it fails with `error`. */
  end(error: Error): void {
    if (this.failure) return;
    this.failure = error;
    this.worker.terminate();
    this.loading?.reject(error);
    for (const job of this.jobs.values()) job.reject(error);
    this.jobs.clear();
  }

  private send(message: EngineRequest): void {
    this.worker.postMessage(message);
  }

  private cancel(id: number): void {
    const job = this.takeJob(id);
    if (!job) return;
    this.send({ type: 'cancel', id });
    job.reject(aborted('Cancelled'));
  }

  private takeJob(id: number): Pending<Clip> | undefined {
    const job = this.jobs.get(id);
    this.jobs.delete(id);
    return job;
  }

  private receive(event: EngineEvent): void {
    switch (event.type) {
      case 'progress':
        return this.options.onProgress?.(event.loaded, event.total);
      case 'checking':
        return this.options.onChecking?.();
      case 'ready':
        void addGpuChecks(event.newGpuChecks);
        return this.loading?.resolve(event.info);
      case 'load-failed':
        return this.end(new Error(event.message));
      case 'clip':
        return this.takeJob(event.id)?.resolve(event.clip);
      case 'synth-failed':
        return this.takeJob(event.id)?.reject(new Error(event.message));
    }
  }
}

export class EngineClient {
  private session: WorkerSession | null = null;
  private ready: Promise<EngineInfo> | null = null;

  /** Loads the model, downloading it if needed. While loaded or loading, returns the same promise. */
  load(options: LoadOptions): Promise<EngineInfo> {
    if (this.ready) return this.ready;
    const session = new WorkerSession(options);
    const ready = session.load();
    this.session = session;
    this.ready = ready;
    ready.catch((error: Error) => {
      session.end(error);
      if (this.session === session) this.forget(); // the next load() tries again
    });
    return ready;
  }

  synth(request: Omit<SynthRequest, 'type' | 'id'>, signal?: AbortSignal): Promise<Clip> {
    if (!this.session) return Promise.reject(new Error('The engine is not loaded'));
    return this.session.synth(request, signal);
  }

  /** Unloads the model, for example to load it on another device. */
  stop(): void {
    this.session?.end(aborted('The engine was stopped'));
    this.forget();
  }

  private forget(): void {
    this.session = null;
    this.ready = null;
  }
}
