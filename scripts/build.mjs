// Compiles src/ into the extension folder, which Chrome can load as it is.
//   npm run build     everything
//   npm run watch     everything, then again on each change (reload the extension to see it)
import { context } from 'esbuild';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { gpuFixes } from './ort-gpu-fixes.mjs';

const PAGES_OUT = 'extension/build';
const ENGINE_OUT = 'extension/vendor/kokoro';
const common = { bundle: true, target: 'chrome116', charset: 'utf8', logLevel: 'warning' };

const scripts = {
  ...common,
  entryPoints: {
    background: 'src/background.ts',
    panel: 'src/panel/panel.ts',
    setup: 'src/setup/setup.ts',
  },
  format: 'esm',
  outdir: PAGES_OUT,
};

// Runs inside web pages, where modules can't be used.
const extractor = {
  ...common,
  entryPoints: { extract: 'src/extract/main.ts' },
  format: 'iife',
  outdir: PAGES_OUT,
};

const engine = {
  ...common,
  entryPoints: { worker: 'src/engine/worker.ts' },
  format: 'esm',
  minify: true,
  outdir: ENGINE_OUT,
  legalComments: 'linked',
  // kokoro-js reads voices from disk under Node; in the browser it downloads them instead.
  alias: Object.fromEntries(['fs/promises', 'path', 'fs', 'url'].map((m) => [m, './scripts/empty.js'])),
  plugins: [gpuFixes],
};

function copyEngineFiles() {
  // The ONNX runtime loads its WebAssembly (CPU + WebGPU build) from next to the worker.
  for (const ext of ['mjs', 'wasm']) {
    const file = `ort-wasm-simd-threaded.jsep.${ext}`;
    cpSync(`node_modules/onnxruntime-web/dist/${file}`, `${ENGINE_OUT}/${file}`);
  }
  cpSync('node_modules/kokoro-js/LICENSE', `${ENGINE_OUT}/kokoro-js.LICENSE`);
  cpSync('node_modules/@huggingface/transformers/LICENSE', `${ENGINE_OUT}/transformers.LICENSE`);
  const { version } = JSON.parse(readFileSync('node_modules/onnxruntime-web/package.json', 'utf8'));
  writeFileSync(
    `${ENGINE_OUT}/onnxruntime.LICENSE`,
    `onnxruntime-web ${version}\nCopyright (c) Microsoft Corporation. Licensed under the MIT License.\n` +
      'https://github.com/microsoft/onnxruntime/blob/main/LICENSE\n',
  );
}

for (const dir of [PAGES_OUT, ENGINE_OUT]) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
}
copyEngineFiles();
const builds = await Promise.all([scripts, extractor, engine].map((options) => context(options)));
await Promise.all(builds.map((build) => build.rebuild()));
if (process.argv.includes('--watch')) {
  await Promise.all(builds.map((build) => build.watch()));
  console.log('watching src/');
} else {
  await Promise.all(builds.map((build) => build.dispose()));
  console.log(`built ${PAGES_OUT} and ${ENGINE_OUT}`);
}
