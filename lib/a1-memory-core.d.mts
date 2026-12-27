export type A1Memory = {
  preferredLanguage?: string;
  responseStyle?: "concise" | "detailed";
  userName?: string;
  notes?: string[];
};
export function normalizeA1Memory(value: unknown): A1Memory;
export function loadMemory(storage?: Storage | null): A1Memory;
export function saveMemory(memory: A1Memory, storage?: Storage | null): boolean;
export function clearMemory(storage?: Storage | null): boolean;
export function memorySummary(memory: A1Memory): string;
export const A1_MEMORY_LIMITS: Readonly<{
  maxSerializedLength: number;
  maxNotes: number;
  maxNoteLength: number;
  maxUserNameLength: number;
  maxPreferredLanguageLength: number;
}>;