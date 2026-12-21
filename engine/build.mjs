// Bundles src/worker.js (kokoro-js + transformers.js + onnxruntime-web) for the extension.
import { build } from 'esbuild';
import { cpSync, mkdirSync, rmSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
const out = '../extension/vendor/kokoro';
rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });
await build({
  entryPoints: ['src/worker.js'],
  bundle: true, format: 'esm', platform: 'browser', target: 'es2022', minify: true,
  outfile: `${out}/worker.js`, legalComments: 'linked',
  // kokoro-js reads voices from disk under Node; in the browser it downloads them instead.
  alias: { 'fs/promises': './src/empty.js', path: './src/empty.js', fs: './src/empty.js', url: './src/empty.js' },
  logLevel: 'warning',
});
// The ONNX runtime loads its WebAssembly (CPU + WebGPU build) from next to the worker.
const ort = 'node_modules/onnxruntime-web/dist';
for (const f of readdirSync(ort)) if (/^ort-wasm-simd-threaded\.jsep\.(mjs|wasm)$/.test(f)) cpSync(`${ort}/${f}`, `${out}/${f}`);
cpSync('node_modules/kokoro-js/LICENSE', `${out}/kokoro-js.LICENSE`);
cpSync('node_modules/@huggingface/transformers/LICENSE', `${out}/transformers.LICENSE`);
writeFileSync(`${out}/onnxruntime.LICENSE`, 'onnxruntime-web ' + JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json')).version +
  '\nCopyright (c) Microsoft Corporation. Licensed under the MIT License.\nhttps://github.com/microsoft/onnxruntime/blob/main/LICENSE\n');
console.log('built', readdirSync(out).join(' '));
