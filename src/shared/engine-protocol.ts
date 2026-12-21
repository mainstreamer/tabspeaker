// Messages between a page (EngineClient) and the voice engine's worker.

export type Device = 'webgpu' | 'wasm';
export type DevicePreference = 'auto' | Device;

/** Why the voice runs on the CPU although the graphics card was wanted. */
export type CpuReason = 'no-gpu' | 'gpu-wrong' | 'gpu-failed';

export interface EngineInfo {
  device: Device;
  threads: number;
  cpuReason: CpuReason | null;
}

/** Self-test results by GPU identity. */
export type GpuChecks = Record<string, 'ok' | 'bad'>;

/** Synthesized speech, with the silence around it cut. Times are in seconds. */
export interface Clip {
  samples: Float32Array<ArrayBuffer>;
  rate: number;
  duration: number;
  /** Where the speech begins and ends inside the clip. */
  speechStart: number;
  speechEnd: number;
  /** How long it took to compute. */
  computeTime: number;
}

export interface LoadRequest {
  type: 'load';
  device: DevicePreference;
  gpuChecks: GpuChecks;
  /** Test a GPU again even if it failed before. */
  recheck: boolean;
}

export interface SynthRequest {
  type: 'synth';
  id: number;
  text: string;
  voice: string;
  speed: number;
}

/** Drops a synth request that hasn't started yet. */
export interface CancelRequest {
  type: 'cancel';
  id: number;
}

export type EngineRequest = LoadRequest | SynthRequest | CancelRequest;

export type EngineEvent =
  | { type: 'progress'; loaded: number; total: number }
  | { type: 'checking' }
  | { type: 'ready'; info: EngineInfo; newGpuChecks: GpuChecks }
  | { type: 'load-failed'; message: string }
  | { type: 'clip'; id: number; clip: Clip }
  | { type: 'synth-failed'; id: number; message: string };
