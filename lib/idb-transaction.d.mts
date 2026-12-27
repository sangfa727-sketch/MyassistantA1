export type TransactionRequest<T> = { result: T; error?: DOMException | null; onsuccess: ((event: Event) => void) | null; onerror: ((event: Event) => void) | null };
export type TransactionLike = { oncomplete: ((event: Event) => void) | null; onabort: ((event: Event) => void) | null; onerror: ((event: Event) => void) | null; error?: DOMException | null; abort(): void };
export type DatabaseLike = { transaction(stores: string | string[], mode: IDBTransactionMode): TransactionLike };
export function runIdbTransaction<T>(db: DatabaseLike, storeNames: string | string[], mode: IDBTransactionMode, schedule: (transaction: TransactionLike) => TransactionRequest<T> | undefined): Promise<T | undefined>;
