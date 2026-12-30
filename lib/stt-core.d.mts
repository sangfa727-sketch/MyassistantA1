export type SttState = "idle" | "downloading" | "loading" | "listening" | "processing" | "error";
export interface SttWord { text: string; join?: boolean; start?: number; end?: number }
export interface SttTranscript { committed: SttWord[]; open: SttWord[]; tail: SttWord[] }
export type SttEvent =
  | { type: "commit"; words: SttWord[] }
  | { type: "replace"; words: SttWord[] }
  | { type: "partial"; open: SttWord[]; tail: SttWord[] };
export declare const STT_STATES: readonly SttState[];
export declare function nextSttState(current: SttState, next: SttState): SttState;
export declare function downloadPercent(received: number, total: number): number | null;
export declare function wordsToText(words: SttWord[]): string;
export declare function createTranscript(): SttTranscript;
export declare function applySttEvent(transcript: SttTranscript, event: SttEvent): SttTranscript;
export declare function transcriptText(transcript: SttTranscript, options?: { partial?: boolean }): string;
export declare function mergeTranscript(existing: string, recognized: string): string;
export declare function detectNumbers(text: string): { hasNumbers: boolean; matches: string[] };
export declare const STT_MESSAGES: Readonly<Record<string, string>>;
export interface SttAssetSpec { id: string; label: string; expectedBytes: number; minBytes: number; required: boolean }
export declare const STT_ASSETS: readonly SttAssetSpec[];
export declare function formatBytes(bytes: number): string;
export declare function deriveModelStatus(assets: { id: string; bytes: number | null }[]): { status: "ready" | "not-downloaded" | "incomplete"; totalBytes: number; missing: string[]; corrupt: string[] };
export declare const STT_MODEL_MESSAGES: Readonly<Record<string, string>>;
