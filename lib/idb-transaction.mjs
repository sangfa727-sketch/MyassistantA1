// Shared IndexedDB transaction boundary. A request succeeding is not a
// commit: callers resolve only after the containing transaction completes.
export function runIdbTransaction(db, storeNames, mode, schedule, onRequestSuccess) {
  return new Promise((resolve, reject) => {
    let transaction;
    let request;
    let result;
    let requestSucceeded = false;
    let settled = false;

    const fail = (error, abort = false) => {
      if (settled) return;
      settled = true;
      if (abort && transaction) {
        try { transaction.abort(); } catch { /* already inactive */ }
      }
      reject(error instanceof Error ? error : new Error("IndexedDB transaction failed."));
    };

    try {
      transaction = db.transaction(storeNames, mode);
      transaction.oncomplete = () => {
        if (settled) return;
        if (request && !requestSucceeded) {
          fail(new Error("IndexedDB transaction completed without its request result."));
          return;
        }
        settled = true;
        resolve(result);
      };
      transaction.onabort = () => fail(transaction.error || new Error("IndexedDB transaction aborted."));
      transaction.onerror = () => fail(transaction.error || new Error("IndexedDB transaction failed."));

      request = schedule(transaction);
      if (request) {
        request.onsuccess = () => {
          result = request.result;
          requestSucceeded = true;
          try { onRequestSuccess?.(result, transaction); }
          catch (error) { fail(error, true); }
        };
        request.onerror = () => fail(request.error || new Error("IndexedDB request failed."));
      }
    } catch (error) {
      fail(error, true);
    }
  });
}
