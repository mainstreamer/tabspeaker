# TabSpeaker - Read It To Me

Listen to any article in your tabs.

Reads web pages aloud with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) running **inside the
browser**, via [kokoro-js](https://www.npmjs.com/package/kokoro-js) on WebGPU or WebAssembly.
No server, no Docker. A **Chrome-only** side-panel extension (Chrome, Brave, Edge, Chromium) extracts
the main content of the page, plays it sentence group by sentence group and highlights each
word. Nothing leaves the computer except the one-time model download from Hugging Face.

## Setup

Build it first (Node 22): `npm ci && npm run build`. Then in Chrome/Brave: `chrome://extensions` →
*Developer mode* → *Load unpacked* → the `extension/` folder of this repository. Or try it in a throwaway profile with `make chromium`.
For the Chrome Web Store: `make zip` → upload `dist/tabspeaker-<version>.zip`.

### First run: the setup page

Installing the extension opens a **setup page** that immediately downloads the voice model
(326 MB) from Hugging Face, then warms it up and tests it. It reports
where the voice runs and how fast ("Runs on the CPU (8 threads) and speaks about 2× faster than
real time") and offers a sample. The device can be changed there. It also explains how to use the extension. Here it took 16 s in total.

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
| Run on | **Automatic** (GPU when it passes the self-test, else CPU), GPU (WebGPU), CPU (WebAssembly) |
| Read code blocks aloud | off by default |

*Load model & check* loads the model and says where it runs (GPU, or CPU with N threads).

### GPU

Some GPUs compute wrong audio without reporting an error, so a GPU has to prove itself:

- **Shader fixes.** `scripts/ort-gpu-fixes.mjs` patches two bugs in ONNX Runtime Web while bundling:
  a float division that made AMD GPUs drop samples (noise instead of speech), and `sin()` of very
  large numbers (long sentences degrade). The build stops if a patch no longer matches.
- **Self-test.** The first time a GPU is used, the engine speaks one known sentence on it and
  compares the spectrum with the CPU's (`src/engine/gpu-check.ts`). If they differ, the voice runs
  on the CPU and the panel says so. The result is remembered per GPU and Chrome version; opening
  the setup page tests a failed GPU again.

Measured on a 2019 MacBook Pro (6-core Intel, 7 s sentence): AMD Radeon Pro 5300M
~3.5× real time, CPU ~0.8-1×.

Another laptop CPU (8 of 20 threads used) reaches ~2.4×. Only the full model is offered: on the CPU
the half-precision one is no faster and the 8-bit one about half as fast, and both have been wrong
or are reported wrong on some GPUs. WebGPU on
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
skipped navigation/references/TOC) lives in `src/extract/`.

## How it works

- The panel starts a module worker (`extension/vendor/kokoro/worker.js`) that runs kokoro-js
  with the ONNX runtime. Chunks are synthesized one at a time, up to a minute ahead of playback.
- Kokoro puts about 0.8 s of silence around every clip. The worker cuts it, and `player.ts` queues
  the clips on the Web Audio clock with set pauses (`PAUSE_*` in `chunks.ts`), so there are no
  random gaps. If the voice is computed slower than real time, playback collects ~6 s first.
- The ONNX runtime (~22 MB WebAssembly) ships inside the extension, because extensions may not
  load code from the internet. Only the model weights and voices are downloaded.
- The panel is cross-origin isolated (COOP/COEP in the manifest) so WebAssembly can use several
  threads (all processors but one, up to 8), and the CSP allows `wasm-unsafe-eval`.
- kokoro-js reports no word timestamps, so word highlighting uses **estimated** timings
  (spread by word length and punctuation pauses over the speech in each chunk). It can drift a
  little within a sentence and resyncs at every chunk.
- Closing the panel unloads the model; it reloads from the browser cache next time.
- Chrome only (Chrome, Edge, Brave and other Chromium browsers); no Firefox build.

## Development

Written in TypeScript without a framework, compiled with esbuild. `make` lists the shortcuts.

| Command | What it does |
|---|---|
| `npm run build` | compile everything into `extension/` |
| `npm run watch` | the same on every change; then reload the extension |
| `npm run typecheck`, `npm test` | check the types, run the tests |
| `npm run format` | format the code |
| `npm run reference` | recompute the GPU self-test's reference after changing the model |
| `make zip` | build, check and package for the Chrome Web Store into `dist/` |

`extension/` holds the static files. In it, `build/` is compiled and not in git; `vendor/kokoro/`,
the voice engine, is compiled too but kept in git.

```
src/background.ts        toolbar icon, context menu, shortcuts -> asks the panel to read a tab
src/panel/               the side panel
  panel.ts                 connects everything below to the page's controls
  reader.ts                decides what to synthesize and play; its state: idle, playing, paused, finished
  player.ts                gapless playback (Web Audio) and media keys
  chunks.ts                splits an article into requests for the voice, and sets the pauses
  article-view.ts          shows the article, highlights sentences and words
src/extract/             runs in the web page: finds the article and turns it into segments
  page-copy.ts             copies the page without menus, ads and hidden parts
  segment-builder.ts       headings, paragraphs, lists, quotes... -> segments
src/engine/              the web worker that runs Kokoro
  load-voice.ts            chooses GPU or CPU and loads the model
  gpu-check.ts             the GPU self-test
src/setup/setup.ts       first-run page: download, test, how-to
src/shared/              used by several of these: engine client, messages, settings
scripts/                 build, packaging check, fixes for ONNX Runtime's GPU shaders
```

## License

<!-- Choose a license (e.g. MIT or Apache-2.0), add it as LICENSE, and name it here. -->
Bundled third-party components keep their own licenses: Mozilla Readability 0.6.0 (Apache-2.0),
kokoro-js and Transformers.js (Apache-2.0), ONNX Runtime Web (MIT); see `extension/vendor/`.
The Kokoro-82M model weights (Apache-2.0) are downloaded from Hugging Face, not included.

## Contact

- Issues and source: https://github.com/mainstreamer/tabspeaker
- Email: tabspeaker@tldr.icu
