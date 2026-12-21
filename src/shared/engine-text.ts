// The engine's state in words.
import type { CpuReason, EngineInfo } from './engine-protocol.ts';

const CPU_REASONS: Record<CpuReason, string> = {
  'no-gpu': 'This browser offers no usable graphics card, so the voice runs on the CPU.',
  'gpu-wrong': 'This graphics card computes the voice incorrectly, so it runs on the CPU.',
  'gpu-failed': 'The graphics card could not run the voice, so it runs on the CPU.',
};

export function describeDevice({ device, threads }: EngineInfo): string {
  if (device === 'webgpu') return 'the graphics card (WebGPU)';
  return `the CPU (${threads} thread${threads === 1 ? '' : 's'})`;
}

export function describeCpuReason({ cpuReason }: EngineInfo): string {
  return cpuReason ? CPU_REASONS[cpuReason] : '';
}

export const errorText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
