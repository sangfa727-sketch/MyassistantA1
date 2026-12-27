export type NoteFallbackData = { notes: unknown[]; categories: unknown[] };
export function readNoteFallback(storage: Pick<Storage, "getItem">, key: string): NoteFallbackData;
export function writeNoteFallback(storage: Pick<Storage, "setItem">, key: string, data: NoteFallbackData): void;
