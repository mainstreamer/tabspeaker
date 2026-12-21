# TabSpeaker - Read It To Me

Listen to any article in your tabs.

Reads web pages aloud with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) running **inside the
browser**, via [kokoro-js](https://www.npmjs.com/package/kokoro-js) on WebGPU or WebAssembly.
No server, no Docker. A **Chrome-only** side-panel extension (Chrome, Brave, Edge, Chromium) extracts
the main content of the page, plays it sentence group by sentence group and highlights each
word. Nothing leaves the computer except the one-time model download from Hugging Face.

## Setup

Chrome/Brave: `chrome://extensions` → *Developer mode* → *Load unpacked* →
the `extension/` folder of this repository. Or try it in a throwaway profile with `make chromium`.
For the Chrome Web Store: `make zip` → upload `dist/tabspeaker-<version>.zip`.

### First run: the setup page

Installing the extension opens a **setup page** that immediately downloads the voice model
(326 MB at the default quality) from Hugging Face, then warms it up and tests it. It reports
where the voice runs and how fast ("Runs on the CPU (8 threads) and speaks about 2× faster than
real time") and offers a sample. Quality and device can be changed there; the download restarts
with the new choice. It also explains how to use the extension. Here it took 16 s in total.

After that, the reading itself waits only for its first sentence:

- Opening the panel loads the cached model in the background right away (about 2 s), and runs
  one tiny warm-up sentence so the first real one doesn't pay for runtime initialisation.
- Text is never cut inside a sentence, because Kokoro gives each request its own intonation. Each
  paragraph's first sentence is sent on its own so its audio starts sooner; after that, whole
  sentences are grouped into requests of up to 350 characters. Only a sentence longer than that
  is split, at a clause break (Kokoro drops anything past ~510 phonemes, about 400 characters).
- Measured on a laptop CPU (20 threads): **Read page → first audio 2.2 s**; jumping to another
  paragraph while reading 3–4 s (the chunk being synthesized can't be interrupted).

If setup was skipped or closed early, the panel says the model isn't downloaded yet (with a
link to the setup page), and *Read page* downloads it first with a progress bar. ⚙ → *Open the
setup page* brings it back any time.

## Settings (⚙)

| Setting | Options |
|---|---|
| Run on | **Automatic** (GPU when the browser offers a real one, else CPU), GPU (WebGPU), CPU (WebAssembly) |
| Voice quality | **Best**: full model, 326 MB (default) · Good: fp16, 163 MB · Compact: 8-bit, 92 MB |
| Read code blocks aloud | off by default |

*Load model & check* loads the model and says where it runs (GPU, or CPU with N threads).

Measured in Chromium on a laptop CPU (8 of 20 threads used; a 225-character paragraph = 14.7 s of speech):

| Quality | Time to synthesize | Speed |
|---|---|---|
| Best (fp32) | 6.0 s | ~2.4× real time |
| Good (fp16) | 7.0 s | ~2.1× real time |
| Compact (q8) | 14.4 s | ~1× real time, can stutter |

On CPU the full model is both the best sounding and the fastest; smaller ones only save download
size. GPU speed is not measured yet. WebGPU on
Linux Chrome may need `chrome://flags/#enable-unsafe-webgpu` and `#enable-vulkan`.
*Automatic* ignores software GPUs (SwiftShader),
which are slower than the CPU path.

## Use

- **Click the toolbar icon** on an article: the side panel opens and reads it. Or right-click →
  *Read page aloud* / *Read selection aloud*, or `Alt+Shift+R` / `Alt+Shift+S`.
- In the panel: `Space` play/pause, `←` `→` paragraph, click a sentence to jump.

### Site access (activeTab)

The extension has **no standing access to websites** (no host permissions), so installing it
shows no "read and change all your data" warning. Chrome gives it temporary access to a tab
when you click its icon, use its right-click menu or press its shortcut on that tab
(`activeTab`), until the tab goes to another page. So after following a link, use the icon or
shortcut again; the panel's own *Read page* button then says so.

Opt-in: ⚙ → *Let the panel's Read buttons work on any page* asks Chrome for access to all
sites (an optional permission, granted only if you accept). Turning it off gives it back. Article extraction (Readability, BBC-style content blocks,
skipped navigation/references/TOC) lives in `extension/extract.js`.

## How it works

- The panel starts a module worker (`extension/vendor/kokoro/worker.js`) that runs kokoro-js
  with the ONNX runtime. Chunks are synthesized one at a time, two ahead of playback.
- The ONNX runtime (~22 MB WebAssembly) ships inside the extension, because extensions may not
  load code from the internet. Only the model weights and voices are downloaded.
- The panel is cross-origin isolated (COOP/COEP in the manifest) so WebAssembly can use several
  threads (up to 8), and the CSP allows `wasm-unsafe-eval`.
- kokoro-js reports no word timestamps, so word highlighting uses **estimated** timings
  (spread by word length and punctuation pauses over the speech in each chunk). It can drift a
  little within a sentence and resyncs at every chunk.
- Closing the panel unloads the model; it reloads from the browser cache next time.
- Chrome only (Chrome, Edge, Brave and other Chromium browsers); no Firefox build.

## Make targets

| Target | What it does |
|---|---|
| `make engine` | rebuild `extension/vendor/kokoro/` from `engine/` (npm + esbuild) |
| `make check` | validate manifest, referenced files and script syntax (`tools/check.mjs`) |
| `make zip` | check, then package for the Chrome Web Store into `dist/` |
| `make chromium` | run the extension in a throwaway Chromium profile |
| `make clean` | delete `dist/` |

## Layout

```
engine/src/worker.js       the worker: kokoro-js load (device/quality), synthesis queue, cancel
engine/build.mjs           esbuild bundle + copies the ONNX runtime files and licenses
extension/kokoro-browser.js  worker client (panel + setup page): load, warm-up, progress, word timings
extension/panel.*          player UI: chunking, prefetch, playback, highlighting, settings
extension/extract.js       runs in the page: block reader / Readability + semantic segmenting
extension/setup.*          first-run page: download, warm-up, speed test, how-to
extension/vendor/          Readability 0.6.0; kokoro/ = built engine (kokoro-js 1.2.1,
                           transformers.js 3.8.1, onnxruntime-web; Apache-2.0 / MIT)
```

## License

<!-- Choose a license (e.g. MIT or Apache-2.0), add it as LICENSE, and name it here. -->
Bundled third-party components keep their own licenses: Mozilla Readability (Apache-2.0),
kokoro-js and Transformers.js (Apache-2.0), ONNX Runtime Web (MIT); see `extension/vendor/`.
The Kokoro-82M model weights (Apache-2.0) are downloaded from Hugging Face, not included.

## Contact

- Issues and source: https://github.com/mainstreamer/tabspeaker
- Email: tabspeaker@tldr.icu
