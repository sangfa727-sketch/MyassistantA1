# Burmese offline speech-to-text (tinyasr)

A1's mic button uses [tinyasr](https://github.com/dkaraush/tinyasr),
an on-device speech recognition library, with its Burmese model
(`my.tzf`, Myanmar script + English code-switching).

- **License:** tinyasr and its models are Apache License 2.0.
  The recognition worker and microphone resampling code in
  `lib/stt-client.ts` are adapted from tinyasr's web demo.
  Voice activity detection uses Silero VAD (MIT), bundled inside the
  tinyasr runtime assets. Models were trained primarily on YODAS v3
  (ESPnet, CC BY 3.0).
- **Privacy:** audio never leaves the device. Recognition runs in a
  Web Worker (WebAssembly); only the finished text enters the chat
  input box, where the user reviews/edits it before sending. Nothing
  is auto-sent and nothing is auto-posted to a ledger.
- **Lazy + offline:** engine and model download only on the first mic
  tap (model ~35.8 MB), then live in Cache Storage
  (`a1-stt-tinyasr-v1`) for offline reuse. App open is unaffected.
- **Runtime assets (CORS-enabled):**
  - engine: `https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@main/web/tinyasr-relaxed.wasm`
    (falls back to `tinyasr.wasm` where relaxed-SIMD is unavailable)
  - model: `https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/my.tzf.gz`
  - VAD: `.../models/silero_vad.onnx.gz`, paragraphs: `.../models/tinypar.tpar.gz`
- **Numbers:** when the transcript contains digits or Burmese number
  words, the UI warns the user to check the figure before sending.

## On-device storage (model manager)

The Me tab has a model-manager card (`components/SttModelManager.tsx`):

- **Status** is derived by measuring every cached asset
  (`getSttModelStatus()` in `lib/stt-client.ts` + pure
  `deriveModelStatus()` in `lib/stt-core.mjs`): `ready` (all required
  assets present and plausibly sized), `not-downloaded`, or
  `incomplete` (something missing/truncated — the card offers a
  re-download instead of the mic failing silently).
- **Pre-download** (`downloadSttModel()`) fetches engine + model + VAD
  + paragraph model into Cache Storage without needing the mic, with
  progress driven by the model file.
- **Persistent storage:** on download the app calls
  `navigator.storage.persist()` and shows the honest result. Granted =
  the browser will not evict the model under storage pressure.
  Denied/unknown = the card says so; the model still works offline
  until the browser evicts it. `navigator.storage.estimate()`
  usage/quota is shown when the browser exposes it.
- **Delete** (`clearSttModel()`) removes the whole
  `a1-stt-tinyasr-v1` cache; next use re-downloads.
- Cache name is versioned (`a1-stt-tinyasr-v1`): bump the suffix when
  asset URLs or the model change, so old caches are abandoned cleanly.

## Reuse in erp2 / scmsv12

This slice is designed to copy across projects:

1. Copy `lib/stt-core.mjs` + `lib/stt-core.d.mts` as-is — framework-free
   pure logic (state machine, transcript assembly, number detection,
   model-status derivation, asset manifest), unit-tested in
   `tests/stt-core.test.mjs`.
2. Copy `lib/stt-client.ts` (React hook `useBurmeseStt` +
   `useSttModelManager`, worker + AudioWorklet sources embedded as
   strings, no binary files in the repo). In a non-React surface,
   keep the exported functions (`getSttModelStatus`,
   `downloadSttModel`, `clearSttModel`, `requestPersistentStorage`)
   and drive them from that UI.
3. Copy `components/SttModelManager.tsx` and the `.stt-model-*` /
   `.stt-status` CSS, adapting theme variables.
4. Change only the cache name per app (e.g. `erp2-stt-tinyasr-v1`) so
   apps on the same origin never fight over one cache. Asset URLs stay
   the same CDN URLs listed above; each device downloads the ~38 MB
   total once per app origin, then works offline.
5. Keep the safety rules: transcript goes into an input for human
   review (never auto-send, never auto-post money entries), warn when
   numbers are detected, audio never leaves the device.
6. Attribution: tinyasr + models Apache License 2.0
   (https://github.com/dkaraush/tinyasr), Silero VAD MIT, YODAS v3
   CC BY 3.0 — keep this notice in each app that ships it.
