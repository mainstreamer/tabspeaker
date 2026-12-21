// Which GPU there is, and whether it computes the voice correctly.
import type { KokoroTTS } from 'kokoro-js';
import { CHECK, compareWithReference } from './gpu-check.ts';
import reference from './gpu-reference.json';

// Raise this when the GPU fixes, the runtime or the check change: every GPU is then tested again.
const CHECK_VERSION = 1;

/**
 * Identifies the GPU, or returns null if there is no real one. Browsers without GPU access offer a
 * software GPU (SwiftShader), which is far slower than the CPU path, so it doesn't count. The
 * browser version is part of the identity because the browser compiles the shaders.
 */
export async function identifyGpu(): Promise<string | null> {
  try {
    const adapter = await navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
    if (!adapter) return null;
    const { vendor, architecture, device, description, isFallbackAdapter } = adapter.info;
    if (isFallbackAdapter || /swiftshader/i.test(`${architecture} ${description}`)) return null;
    const browser = navigator.userAgent.match(/Chrome\/(\d+)/)?.[1] ?? '';
    return [vendor, architecture, device, description, browser, `v${CHECK_VERSION}`].join('|');
  } catch {
    return null;
  }
}

/** Speaks the check sentence and compares it with the CPU's version. */
export async function speaksCorrectly(tts: KokoroTTS): Promise<boolean> {
  const { audio, sampling_rate } = await tts.generate(CHECK.text, { voice: CHECK.voice, speed: CHECK.speed });
  const { ok, difference } = compareWithReference(audio, sampling_rate, reference);
  console.info(`TabSpeaker GPU check: ${ok ? 'passed' : 'FAILED'}, ${difference.toFixed(2)} dB from the CPU`);
  return ok;
}
