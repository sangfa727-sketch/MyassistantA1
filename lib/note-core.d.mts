export type NoteCalculation = {
  line: number;
  expression: string;
  value: number;
  display: string;
  isTotal?: boolean;
  variable?: string;
  answered?: boolean;
  stale?: boolean;
};
export type NoteTask = { line: number; done: boolean; title: string };
export type SearchableNote = {
  id: string;
  title: string;
  content: string;
  tags?: string[];
  categoryId?: string | null;
  updatedAt: number;
  trashedAt?: number | null;
};
export function normalizeDigits(text: unknown): string;
export function formatNumber(value: number): string;
export function evaluateNoteCalculations(content: string): NoteCalculation[];
export function calculationForLine(content: string, lineIndex: number): NoteCalculation | null;
export function extractTasks(content: string): NoteTask[];
export function toggleTaskLine(content: string, lineIndex: number): string;
export function extractInternalLinks(content: string): string[];
export function wordCount(content: string): number;
export function readingMinutes(content: string): number;
export function noteTitleFromContent(content: string, fallback?: string): string;
export function searchNotes<T extends SearchableNote>(
  notes: T[],
  query: string,
  categoryNameById?: Record<string, string>
): { note: T; score: number; snippet: string }[];
export function relatedNotes<T extends SearchableNote>(note: T, notes: T[], limit?: number): T[];
export function backlinksFor<T extends SearchableNote>(note: T, notes: T[]): T[];
export const NOTE_TEMPLATES: { id: string; icon: string; name: string; nameMy: string; title: string; content: string }[];
export const DEFAULT_CATEGORIES: { id: string; name: string; nameMy: string; icon: string; color: string; parentId: string | null }[];

export type NoteBlock = {
  id: string;
  type: "h1" | "h2" | "h3" | "p" | "bullet" | "number" | "check" | "quote" | "code" | "divider";
  text: string;
  checked?: boolean;
};
export function parseNoteBlocks(content: string): NoteBlock[];
export function serializeNoteBlocks(blocks: NoteBlock[]): string;
export type ReminderPreset = { id: string; label: string; at: number };
export function reminderAtOffset(now: number, dayOffset: number, hour: number, minute: number): number;
export function reminderPresets(now?: number): ReminderPreset[];
