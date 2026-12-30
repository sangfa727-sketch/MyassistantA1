"use client";

// Burmese offline speech-to-text for A1, powered by tinyasr
// (Apache-2.0, https://github.com/dkaraush/tinyasr). The WASM engine and
// the Burmese model are fetched lazily on the first mic tap — never at app
// open — then kept in Cache Storage so later use works fully offline.
// Audio never leaves the device: recognition runs in a Web Worker.
//
// Runtime assets (both CORS-enabled, verified 2026-12-31):
//   engine  https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@main/web/tinyasr-relaxed.wasm
//   model   https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models/my.tzf.gz
//   VAD     .../models/silero_vad.onnx.gz   paragraph .../models/tinypar.tpar.gz

import { useCallback, useEffect, useRef, useState } from "react";
import {
  applySttEvent,
  createTranscript,
  detectNumbers,
  downloadPercent,
  nextSttState,
  transcriptText,
  deriveModelStatus,
  STT_MESSAGES,
  type SttEvent,
  type SttState,
  type SttTranscript,
} from "./stt-core.mjs";

const WASM_RELAXED = "https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@main/web/tinyasr-relaxed.wasm";
const WASM_PLAIN = "https://cdn.jsdelivr.net/gh/dkaraush/tinyasr@main/web/tinyasr.wasm";
const HF_MODELS = "https://huggingface.co/TelegramMessenger/TinyASR/resolve/main/models";
const MODEL_URL = `${HF_MODELS}/my.tzf.gz`;
const VAD_URL = `${HF_MODELS}/silero_vad.onnx.gz`;
const PARA_URL = `${HF_MODELS}/tinypar.tpar.gz`;
const CACHE_NAME = "a1-stt-tinyasr-v1";
const MODEL_BYTES = 35838550;

// Recognition worker, adapted from tinyasr's web demo (Apache-2.0):
// single-thread instantiate, one model, one streaming session.
const WORKER_SRC = `
let MEM, x = null, vad = null, para = null, S = 0, M = 0;
const BEAM = 1;
const mem = () => new Uint8Array(MEM.buffer);
function str(p) { if (!p) return null; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); }
function put(b) { const p = x.tinyasr_alloc(b.length); mem().set(b, p); return [p, b.length]; }
function cstr(s) { return put(new TextEncoder().encode(s + "\\0")); }
function free(a) { x.tinyasr_dealloc(a[0], a[1]); }
function withPcm(a, f) {
  const p = x.tinyasr_alloc(a.length * 4);
  new Float32Array(MEM.buffer, p, a.length).set(a);
  try { return f(p); } finally { x.tinyasr_dealloc(p, a.length * 4); }
}
function load(buf) {
  const a = put(new Uint8Array(buf)), v = put(vad), err = x.tinyasr_alloc(256);
  const m = x.tinyasr_load(a[0], a[1], v[0], v[1], err, 256);
  free(a); free(v);
  const e = str(err); x.tinyasr_dealloc(err, 256);
  if (!m) throw new Error(e || "model load failed");
  if (para) {
    const pb = put(para), pe = x.tinyasr_alloc(256);
    x.tinyasr_set_para(m, pb[0], pb[1], pe, 256);
    free(pb); x.tinyasr_dealloc(pe, 256);
  }
  M = m;
}
function stop() {
  if (!S) return;
  postMessage({ type: "events", ev: JSON.parse(str(x.tinyasr_session_finish(S))) });
  x.tinyasr_session_free(S); S = 0;
}
onmessage = async (ev) => {
  const m = ev.data;
  try {
    if (m.type === "init") {
      vad = new Uint8Array(m.vad);
      para = m.para ? new Uint8Array(m.para) : null;
      const now = () => performance.now() / 1000;
      x = new WebAssembly.Instance(new WebAssembly.Module(m.wasm), { env: { now } }).exports;
      MEM = x.memory;
      load(m.model);
      postMessage({ type: "ready" });
    } else if (m.type === "start") {
      stop();
      const l = cstr("my"), err = x.tinyasr_alloc(512);
      mem()[err] = 0;
      S = x.tinyasr_session_new(M, l[0], x.tinyasr_clock(), BEAM, 0, err, 512);
      const e = str(err); free(l); x.tinyasr_dealloc(err, 512);
      if (!S) throw new Error(e || "session start failed");
      postMessage({ type: "started" });
    } else if (m.type === "audio") {
      if (S) postMessage({ type: "events", ev: JSON.parse(str(withPcm(m.x, (p) => x.tinyasr_session_push(S, p, m.x.length)))) });
    } else if (m.type === "stop") {
      stop();
      postMessage({ type: "stopped" });
    }
  } catch (err) { postMessage({ type: "error", text: String((err && err.message) || err) }); }
};
`;

// Mic capture at the device rate, resampled to 16 kHz in an AudioWorklet
// (adapted from tinyasr's web demo, Apache-2.0).
const WORKLET_SRC = `class P extends AudioWorkletProcessor{constructor(){super();this.r=sampleRate/16000;this.t=0;this.p=0;this.q=0;this.o=[]}
process(i){const c=i[0][0];if(!c)return true;const r=this.r,n=c.length,x=new Float32Array(n);
for(let j=0;j<n;j++){const a=j>0?c[j-1]:this.p,b=c[j],d=j+1<n?c[j+1]:c[j];x[j]=r>=2?(a+b+d)/3:b}
let t=this.t;while(t<n-1){const k=Math.floor(t),f=t-k,a=k<0?this.q:x[k];this.o.push(a+(x[k+1]-a)*f);t+=r}
this.t=t-n;this.p=c[n-1];this.q=x[n-1];
if(this.o.length>=640){const o=Float32Array.from(this.o);this.o=[];this.port.postMessage(o,[o.buffer])}return true}}
registerProcessor("a1-stt-p",P)`;

async function gunzip(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const b = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  if (typeof DecompressionStream === "undefined") throw new Error("unsupported");
  return new Response(
    new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")),
  ).arrayBuffer();
}

// Cache Storage first (offline after first download), network second with
// progress for the big model file.
async function fetchAsset(
  url: string,
  onProgress?: (percent: number | null) => void,
): Promise<ArrayBuffer> {
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE_NAME); } catch { cache = null; }
  if (cache) {
    const hit = await cache.match(url);
    if (hit) { onProgress?.(100); return hit.arrayBuffer(); }
  }
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`download ${response.status}`);
  const total = Number(response.headers.get("content-length")) || MODEL_BYTES;
  const reader = response.body.getReader();
  const parts: Uint8Array[] = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    received += value.length;
    onProgress?.(downloadPercent(received, total));
  }
  const buf = await new Blob(parts as BlobPart[]).arrayBuffer();
  if (cache) {
    try { await cache.put(url, new Response(buf.slice(0))); } catch { /* quota: still usable this session */ }
  }
  return buf;
}

async function fetchWasm(): Promise<ArrayBuffer> {
  try {
    const relaxed = await fetchAsset(WASM_RELAXED);
    if (WebAssembly.validate(relaxed)) return relaxed;
  } catch { /* fall through to the plain build */ }
  return fetchAsset(WASM_PLAIN);
}

export interface SttHook {
  state: SttState;
  progress: number | null;
  partialText: string;
  error: string;
  hasNumbers: boolean;
  toggle: () => void;
}

export function useBurmeseStt(options: {
  onPartial: (text: string) => void;
  onFinal: (text: string) => void;
}): SttHook {
  const [state, setState] = useState<SttState>("idle");
  const [progress, setProgress] = useState<number | null>(null);
  const [partialText, setPartialText] = useState("");
  const [error, setError] = useState("");
  const stateRef = useRef<SttState>("idle");
  const workerRef = useRef<Worker | null>(null);
  const readyRef = useRef(false);
  const micRef = useRef<{ stream: MediaStream; ctx: AudioContext } | null>(null);
  const transcriptRef = useRef<SttTranscript>(createTranscript());
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const move = useCallback((next: SttState) => {
    stateRef.current = nextSttState(stateRef.current, next);
    setState(stateRef.current);
  }, []);

  const fail = useCallback((message: string) => {
    setError(message);
    stateRef.current = "error";
    setState("error");
  }, []);

  const closeMic = useCallback(() => {
    micRef.current?.stream.getTracks().forEach((t) => t.stop());
    void micRef.current?.ctx.close().catch(() => {});
    micRef.current = null;
  }, []);

  useEffect(() => () => { closeMic(); workerRef.current?.terminate(); }, [closeMic]);

  const ensureEngine = useCallback(async () => {
    if (readyRef.current && workerRef.current) return;
    move("downloading");
    setProgress(0);
    void requestPersistentStorage();
    const [wasm, modelGz, vadGz, paraGz] = await Promise.all([
      fetchWasm(),
      fetchAsset(MODEL_URL, (p) => setProgress(p)),
      fetchAsset(VAD_URL),
      fetchAsset(PARA_URL).catch(() => null),
    ]);
    move("loading");
    const [model, vad, para] = await Promise.all([
      gunzip(modelGz),
      gunzip(vadGz),
      paraGz ? gunzip(paraGz).catch(() => null) : Promise.resolve(null),
    ]);
    const src = URL.createObjectURL(new Blob([WORKER_SRC], { type: "text/javascript" }));
    const worker = new Worker(src);
    workerRef.current = worker;
    await new Promise<void>((resolve, reject) => {
      worker.onmessage = (ev: MessageEvent) => {
        const m = ev.data;
        if (m.type === "ready") { URL.revokeObjectURL(src); resolve(); }
        else if (m.type === "error") { if (readyRef.current) fail(STT_MESSAGES.generic); else reject(new Error(m.text)); }
        else if (m.type === "events") {
          for (const e of m.ev as SttEvent[]) {
            transcriptRef.current = applySttEvent(transcriptRef.current, e);
          }
          const text = transcriptText(transcriptRef.current);
          setPartialText(text);
          optionsRef.current.onPartial(text);
        } else if (m.type === "stopped") {
          const text = transcriptText(transcriptRef.current, { partial: false })
            || transcriptText(transcriptRef.current);
          setPartialText("");
          move("idle");
          optionsRef.current.onFinal(text);
        }
      };
      worker.onerror = () => reject(new Error("worker"));
      const transfer: Transferable[] = [wasm, model, vad];
      if (para) transfer.push(para);
      worker.postMessage({ type: "init", wasm, model, vad, para }, transfer);
    });
    readyRef.current = true;
  }, [move]);

  const start = useCallback(async () => {
    setError("");
    setPartialText("");
    transcriptRef.current = createTranscript();
    try {
      if (!navigator.mediaDevices?.getUserMedia || typeof AudioContext === "undefined") {
        fail(STT_MESSAGES.unsupported);
        return;
      }
      await ensureEngine();
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      const ctx = new AudioContext();
      const workletUrl = URL.createObjectURL(new Blob([WORKLET_SRC], { type: "text/javascript" }));
      await ctx.audioWorklet.addModule(workletUrl);
      URL.revokeObjectURL(workletUrl);
      const node = new AudioWorkletNode(ctx, "a1-stt-p");
      node.port.onmessage = (ev: MessageEvent<Float32Array>) => {
        workerRef.current?.postMessage({ type: "audio", x: ev.data }, [ev.data.buffer]);
      };
      ctx.createMediaStreamSource(stream).connect(node);
      if (ctx.state === "suspended") await ctx.resume();
      micRef.current = { stream, ctx };
      workerRef.current?.postMessage({ type: "start" });
      move("listening");
    } catch (err) {
      closeMic();
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError" || name === "SecurityError") fail(STT_MESSAGES.permissionDenied);
      else if (name === "NotFoundError" || name === "OverconstrainedError") fail(STT_MESSAGES.noMic);
      else if (err instanceof Error && err.message === "unsupported") fail(STT_MESSAGES.unsupported);
      else if (!readyRef.current) fail(STT_MESSAGES.downloadFailed);
      else fail(STT_MESSAGES.generic);
    }
  }, [closeMic, ensureEngine, fail, move]);

  const stop = useCallback(() => {
    closeMic();
    move("processing");
    workerRef.current?.postMessage({ type: "stop" });
  }, [closeMic, move]);

  const toggle = useCallback(() => {
    const s = stateRef.current;
    if (s === "listening") stop();
    else if (s === "idle" || s === "error") void start();
  }, [start, stop]);

  return {
    state,
    progress,
    partialText,
    error,
    hasNumbers: detectNumbers(partialText).hasNumbers,
    toggle,
  };
}


// --- On-device model manager ---
// The model lives in Cache Storage on the device. Browsers may evict
// Cache Storage under storage pressure unless the origin is granted
// persistent storage, so we request it on download and report the
// honest result in the UI.

export interface SttModelStatus {
  status: "ready" | "not-downloaded" | "incomplete";
  totalBytes: number;
  missing: string[];
  corrupt: string[];
  persistent: boolean | null; // null = browser does not expose it
  usageBytes: number | null;
  quotaBytes: number | null;
}

const ASSET_URLS: Record<string, string[]> = {
  engine: [WASM_RELAXED, WASM_PLAIN],
  model: [MODEL_URL],
  vad: [VAD_URL],
  para: [PARA_URL],
};

export async function requestPersistentStorage(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch { return null; }
}

async function storageInfo(): Promise<{ persistent: boolean | null; usageBytes: number | null; quotaBytes: number | null }> {
  let persistent: boolean | null = null, usageBytes: number | null = null, quotaBytes: number | null = null;
  try { if (navigator.storage?.persisted) persistent = await navigator.storage.persisted(); } catch { /* keep null */ }
  try {
    const est = await navigator.storage?.estimate?.();
    if (est) { usageBytes = est.usage ?? null; quotaBytes = est.quota ?? null; }
  } catch { /* keep null */ }
  return { persistent, usageBytes, quotaBytes };
}

// Integrity check: measure every cached asset. Missing or implausibly
// small assets report "incomplete" so the UI can offer a re-download
// instead of the mic failing silently later.
export async function getSttModelStatus(): Promise<SttModelStatus> {
  const measured: { id: string; bytes: number | null }[] = [];
  let cache: Cache | null = null;
  try { cache = await caches.open(CACHE_NAME); } catch { cache = null; }
  for (const [id, urls] of Object.entries(ASSET_URLS)) {
    let bytes: number | null = null;
    if (cache) {
      for (const url of urls) {
        const hit = await cache.match(url).catch(() => undefined);
        if (hit) { bytes = (await hit.blob()).size; break; }
      }
    }
    measured.push({ id, bytes });
  }
  const derived = deriveModelStatus(measured);
  return { ...derived, ...(await storageInfo()) };
}

// Pre-download everything into Cache Storage (no mic needed) and ask the
// browser to keep it permanently. Progress is driven by the model file.
export async function downloadSttModel(onProgress?: (percent: number | null) => void): Promise<SttModelStatus> {
  await requestPersistentStorage();
  await Promise.all([
    fetchWasm(),
    fetchAsset(MODEL_URL, onProgress),
    fetchAsset(VAD_URL),
    fetchAsset(PARA_URL).catch(() => null),
  ]);
  const status = await getSttModelStatus();
  if (status.status !== "ready") throw new Error("incomplete download");
  return status;
}

export async function clearSttModel(): Promise<SttModelStatus> {
  try { await caches.delete(CACHE_NAME); } catch { /* already gone */ }
  return getSttModelStatus();
}

export function useSttModelManager() {
  const [status, setStatus] = useState<SttModelStatus | null>(null);
  const [downloading, setDownloading] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState("");
  const refresh = useCallback(async () => {
    try { setStatus(await getSttModelStatus()); } catch { /* keep previous */ }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const download = useCallback(async () => {
    setError(""); setDownloading(true); setProgress(0);
    try { setStatus(await downloadSttModel((p) => setProgress(p))); }
    catch { setError("failed"); await refresh(); }
    finally { setDownloading(false); setProgress(null); }
  }, [refresh]);
  const clear = useCallback(async () => {
    setError("");
    try { setStatus(await clearSttModel()); } catch { await refresh(); }
  }, [refresh]);
  return { status, downloading, progress, error, download, clear, refresh };
}
