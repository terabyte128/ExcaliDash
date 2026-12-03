// A single scratch sketch that lives only in this browser until it is saved
// as a drawing. IndexedDB (rather than localStorage) holds pasted images.

const DB_NAME = "excalidash-scratch";
const STORE = "sketch";
const KEY = "current";

export type ScratchSketch = {
  elements: readonly any[];
  appState: Record<string, any>;
  files: Record<string, any>;
  updatedAt: number;
};

let database: Promise<IDBDatabase> | null = null;

const openDatabase = () =>
  (database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => request.result.createObjectStore(STORE);
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => {
      database = null;
      reject(request.error);
    };
  }));

const run = async <T>(
  mode: IDBTransactionMode,
  action: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T> => {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const transaction = db.transaction(STORE, mode);
    const request = action(transaction.objectStore(STORE));
    transaction.oncomplete = () => resolve(request.result);
    transaction.onerror = transaction.onabort = () => reject(transaction.error);
  });
};

export const loadScratchSketch = async (): Promise<ScratchSketch | null> =>
  (await run<ScratchSketch | undefined>("readonly", (store) =>
    store.get(KEY),
  )) ?? null;

export const saveScratchSketch = async (sketch: ScratchSketch) => {
  await run("readwrite", (store) => store.put(sketch, KEY));
};

export const deleteScratchSketch = async () => {
  await run("readwrite", (store) => store.delete(KEY));
};

export const isScratchSketchEmpty = (sketch: ScratchSketch | null) =>
  !sketch?.elements.some((element) => !element?.isDeleted);
