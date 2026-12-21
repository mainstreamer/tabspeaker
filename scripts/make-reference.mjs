// Writes src/engine/gpu-reference.json: how the check sentence sounds when computed on the CPU.
// Run it again (npm run reference) after changing the model, kokoro-js or the check sentence.
// Downloads the model (326 MB) unless given a folder holding onnx/model.onnx:
//   npm run reference -- <folder>
import { writeFileSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { env } from '@huggingface/transformers';
import { build } from 'esbuild';
import { KokoroTTS } from 'kokoro-js';

const { CHECK, fingerprint } = await importTypeScript('src/engine/gpu-check.ts');

let model = 'onnx-community/Kokoro-82M-v1.0-ONNX';
if (process.argv[2]) {
  const folder = resolve(process.argv[2]);
  env.localModelPath = dirname(folder);
  env.allowRemoteModels = false;
  model = basename(folder);
}
const tts = await KokoroTTS.from_pretrained(model, { dtype: 'fp32', device: 'cpu' });
const { audio, sampling_rate } = await tts.generate(CHECK.text, { voice: CHECK.voice, speed: CHECK.speed });
const levels = fingerprint(audio, sampling_rate);
writeFileSync('src/engine/gpu-reference.json', JSON.stringify(levels) + '\n');
console.log(`wrote ${levels.length} values for ${(audio.length / sampling_rate).toFixed(1)} s of speech`);

async function importTypeScript(file) {
  const { outputFiles } = await build({ entryPoints: [file], bundle: true, format: 'esm', write: false });
  return import(`data:text/javascript;base64,${Buffer.from(outputFiles[0].text).toString('base64')}`);
}
