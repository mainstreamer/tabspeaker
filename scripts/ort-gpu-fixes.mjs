// Fixes for two bugs in ONNX Runtime Web's GPU (WebGPU) shaders, applied while bundling.
// Both are still in onnxruntime-web 1.31.1. The build stops if a fix no longer matches, so an
// upgrade can't drop one silently: check whether upstream fixed it, then adapt or remove it here.
//
// 1. ConvTranspose finds the input samples that contribute to an output with a float division and
//    skips those where fract(x / stride) > 0. WGSL allows division an error of 2.5 ULP: an AMD
//    Radeon Pro 5300M computes 6/6 as 0.99999994, so every sample was skipped (noise instead of
//    speech, stride 6). The remainder is now computed with integers.
// 2. sin(x) loses precision for large x on GPUs. Kokoro's pitch oscillator never wraps its phase:
//    after 7 s of speech it passes 250,000, where GPU results are useless. x is now reduced to
//    -pi..pi first. 2*pi is split in two (6.28125 has few bits, so k * 6.28125 stays exact).
//
// Related report: https://github.com/microsoft/onnxruntime/issues/29807
import { readFileSync } from 'node:fs';

const FIXES = [
  {
    name: 'ConvTranspose stride check',
    find: /let dy([RC]) = \((\$\{\w+\})\(dy\1Corner\) \+ \2\(w\1\)\) \/ \2\((uniforms\.strides(?:\[0\]|\.y))\);/g,
    count: 2,
    replace: (_, axis, type, stride) =>
      `let n${axis} = i32(dy${axis}Corner) + i32(w${axis}); ` +
      `let dy${axis} = select(${type}(-1.0), ${type}(n${axis} / i32(${stride})), n${axis} >= 0 && n${axis} % i32(${stride}) == 0);`,
  },
  {
    name: 'Sin range reduction',
    find: /"Sin","sin"\)/g,
    count: 1,
    replace: () =>
      '"Sin",a=>`sin((${a} - round(${a} * 0.15915494) * 6.28125) - round(${a} * 0.15915494) * 0.0019353072)`)',
  },
];

function applyFixes(source, file) {
  return FIXES.reduce((fixed, { name, find, count, replace }) => {
    const found = fixed.match(find)?.length ?? 0;
    if (found !== count) {
      throw new Error(`GPU fix "${name}" matched ${found} places in ${file}, expected ${count}.`);
    }
    return fixed.replace(find, replace);
  }, source);
}

/** esbuild plugin. Fails the build unless exactly one ONNX Runtime file was patched. */
export const gpuFixes = {
  name: 'ort-gpu-fixes',
  setup(build) {
    const patched = new Set();
    build.onStart(() => patched.clear());
    build.onLoad({ filter: /onnxruntime-web[\\/]dist[\\/]ort\..*\.m?js$/ }, ({ path }) => {
      patched.add(path);
      return { contents: applyFixes(readFileSync(path, 'utf8'), path), loader: 'js' };
    });
    build.onEnd(() => {
      if (patched.size === 1) return undefined;
      return {
        errors: [{ text: `The GPU fixes were applied to ${patched.size} ONNX Runtime files, expected 1.` }],
      };
    });
  },
};
