const DB_NAME = 'sosta_motion_audio_cache_v1';
const STORE_NAME = 'audio_clips';
const DB_VERSION = 1;

function openAudioDb(): Promise<IDBDatabase | null> {
  if (typeof window === 'undefined' || typeof indexedDB === 'undefined') {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

/**
 * Persists a generated motion voiceover audio URL/data-URL in IndexedDB
 * so localStorage quota pruning never forces paid TTS regeneration.
 */
export async function saveMotionAudio(
  key: string,
  audioDataUrl: string
): Promise<void> {
  const cleanKey = key.trim();
  if (!cleanKey || !audioDataUrl || !audioDataUrl.startsWith('data:audio/')) {
    return;
  }
  const db = await openAudioDb();
  if (!db) return;
  try {
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).put(audioDataUrl, cleanKey);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // Ignore IndexedDB quota/privacy mode errors
  } finally {
    db.close();
  }
}

/**
 * Loads a previously cached voiceover audio data-URL from IndexedDB (zero API cost).
 */
export async function loadMotionAudio(key: string): Promise<string | null> {
  const cleanKey = key.trim();
  if (!cleanKey) return null;
  const db = await openAudioDb();
  if (!db) return null;
  try {
    return await new Promise<string | null>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(cleanKey);
      req.onsuccess = () => {
        const val = req.result;
        resolve(typeof val === 'string' && val.startsWith('data:audio/') ? val : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  } finally {
    db.close();
  }
}
