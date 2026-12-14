import type { SavedInvoiceRecord } from '../types/invoice';
import { toSafeInvoiceDocId } from './sharedHistoryHelpers';

const IDB_NAME = 'proforma_invoice_db_v1';
const IDB_STORE = 'kv';

function openKvDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(IDB_NAME, 1);
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function readIdbValue<T>(key: string): Promise<T | null> {
  const db = await openKvDb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const store = tx.objectStore(IDB_STORE);
      const req = store.get(key);
      req.onsuccess = () => resolve((req.result as T | undefined) ?? null);
      req.onerror = () => resolve(null);
      tx.oncomplete = () => db.close();
      tx.onerror = () => db.close();
    } catch {
      db.close();
      resolve(null);
    }
  });
}

export async function writeIdbValue<T>(key: string, value: T): Promise<boolean> {
  const db = await openKvDb();
  if (!db) return false;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      const store = tx.objectStore(IDB_STORE);
      store.put(value, key);
      tx.oncomplete = () => {
        db.close();
        resolve(true);
      };
      tx.onerror = () => {
        db.close();
        resolve(false);
      };
    } catch {
      db.close();
      resolve(false);
    }
  });
}

export function saveHistoryToLocalStorageSafely(
  historyKey: string,
  catalogKey: string,
  records: SavedInvoiceRecord[],
): boolean {
  try {
    localStorage.setItem(historyKey, JSON.stringify(records));
    return true;
  } catch {
    // If catalog cache filled up the ~5MB localStorage quota, evict catalog cache
    // (catalog is stored in IndexedDB & auto-synced from Google Sheets) so history never gets lost.
    try {
      localStorage.removeItem(catalogKey);
      localStorage.setItem(historyKey, JSON.stringify(records));
      return true;
    } catch {
      return false;
    }
  }
}

export function mergeInitialLocalHistories(
  currentRecords: SavedInvoiceRecord[],
  recoveredRecords: SavedInvoiceRecord[],
  deletedIds: Set<string> = new Set(),
): SavedInvoiceRecord[] {
  const byId = new Map<string, SavedInvoiceRecord>();
  for (const rec of recoveredRecords) {
    const safeId = toSafeInvoiceDocId(rec.id);
    if (deletedIds.has(safeId)) continue;
    byId.set(safeId, { ...rec, id: safeId });
  }
  for (const rec of currentRecords) {
    const safeId = toSafeInvoiceDocId(rec.id);
    if (deletedIds.has(safeId)) continue;
    const prev = byId.get(safeId);
    if (prev && prev.savedAt > rec.savedAt) {
      continue;
    }
    byId.set(safeId, { ...rec, id: safeId });
  }
  return Array.from(byId.values()).sort((a, b) => b.savedAt.localeCompare(a.savedAt));
}
