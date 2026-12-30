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
