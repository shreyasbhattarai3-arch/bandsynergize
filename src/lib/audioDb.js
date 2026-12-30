// Tiny IndexedDB wrapper for storing audio blobs, keyed by track id.
// No dependencies. Blobs are stored natively, so no base64 conversion.

const DB_NAME = 'bandSynergizeAudio';
const STORE = 'blobs';

function openDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function run(mode, fn) {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => {
      db.close();
      resolve(req.result);
    };
    tx.onerror = tx.onabort = () => {
      db.close();
      reject(tx.error);
    };
  });
}

export const saveAudio = (id, blob) => run('readwrite', (s) => s.put(blob, id));
export const loadAudio = (id) => run('readonly', (s) => s.get(id));
export const deleteAudio = (id) => run('readwrite', (s) => s.delete(id));
