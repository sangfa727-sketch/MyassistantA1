"use client";

// Model manager card for the Me tab: shows whether the Burmese offline
// STT model is saved on this device, downloads it ahead of time, and
// can delete it. One tap = one action; status text is honest about
// persistent-storage grant and cache integrity.

import { useSttModelManager } from "../lib/stt-client";
import { formatBytes, STT_MODEL_MESSAGES } from "../lib/stt-core.mjs";

export default function SttModelManager({ confirmDelete }: { confirmDelete: (msg: string) => Promise<boolean> }) {
  const m = useSttModelManager();
  const s = m.status;
  const ready = s?.status === "ready";

  async function onDelete() {
    if (await confirmDelete("အသံ model ကို device ထဲက ဖျက်မလား? နောက်တစ်ခါ သုံးရင် ပြန်ဒေါင်းရပါမယ်။")) {
      await m.clear();
    }
  }

  return (
    <div className="stt-model-card">
      <div className="stt-model-head">
        <span aria-hidden="true">🎙</span>
        <div>
          <strong>{STT_MODEL_MESSAGES.title}</strong>
          <small>
            {m.downloading
              ? `${STT_MODEL_MESSAGES.downloading}${m.progress !== null ? ` ${m.progress}%` : ""}`
              : !s
                ? STT_MODEL_MESSAGES.checking
                : ready
                  ? `${STT_MODEL_MESSAGES.ready} · ${formatBytes(s.totalBytes)}`
                  : s.status === "incomplete"
                    ? STT_MODEL_MESSAGES.incomplete
                    : STT_MODEL_MESSAGES.notDownloaded}
          </small>
        </div>
        <b className={ready ? "stt-model-badge on" : "stt-model-badge"}>{ready ? "OFFLINE ✓" : "—"}</b>
      </div>

      {m.downloading && (
        <span className="stt-progress stt-model-progress"><i style={{ width: `${m.progress ?? 0}%` }} /></span>
      )}
      {m.error && <p className="stt-model-error">{STT_MODEL_MESSAGES.failed}</p>}

      {s && !m.downloading && (
        <p className="stt-model-meta">
          {s.persistent === null
            ? "အမြဲသိမ်း (persistent): ဒီ browser က မပြပါ"
            : s.persistent
              ? STT_MODEL_MESSAGES.persistentYes
              : STT_MODEL_MESSAGES.persistentNo}
          {s.usageBytes !== null && s.quotaBytes !== null && (
            <> · Storage {formatBytes(s.usageBytes)} / {formatBytes(s.quotaBytes)}</>
          )}
        </p>
      )}

      <div className="stt-model-actions">
        {!ready && (
          <button className="stt-model-primary" onClick={() => void m.download()} disabled={m.downloading}>
            {s?.status === "incomplete" ? STT_MODEL_MESSAGES.redownload : STT_MODEL_MESSAGES.download}
          </button>
        )}
        {ready && (
          <>
            <button onClick={() => void m.download()} disabled={m.downloading}>{STT_MODEL_MESSAGES.redownload}</button>
            <button className="stt-model-danger" onClick={() => void onDelete()} disabled={m.downloading}>{STT_MODEL_MESSAGES.delete}</button>
          </>
        )}
      </div>
    </div>
  );
}
