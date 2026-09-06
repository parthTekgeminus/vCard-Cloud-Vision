/**
 * Native IndexedDB Outbox Queue for PWA Offline Card Jobs
 * Stores binary Blobs safely on the device with zero external dependencies.
 */

export interface OfflineQueuedJob {
  id: string;
  timestamp: number;
  frontBlob: Blob;
  backBlob: Blob | null;
  frontFileName: string;
  backFileName?: string | null;
  status: "queued" | "uploading" | "failed";
  retryCount: number;
  lastError?: string;
}

const DB_NAME = "bizscan_offline_db";
const DB_VERSION = 1;
const STORE_NAME = "card_jobs";

function generateUUID(): string {
  if (typeof crypto !== "undefined" && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return "offline-" + Date.now() + "-" + Math.random().toString(36).substring(2, 9);
}

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === "undefined" || !window.indexedDB) {
      reject(new Error("IndexedDB is not supported on this device/environment."));
      return;
    }

    const request = window.indexedDB.open(DB_NAME, DB_VERSION);

    request.onupgradeneeded = (event) => {
      const db = (event.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: "id" });
        store.createIndex("timestamp", "timestamp", { unique: false });
        store.createIndex("status", "status", { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error("Failed to open IndexedDB"));
  });
}

/**
 * Adds a new card job into the offline outbox queue.
 */
export async function enqueueOfflineJob(
  frontBlob: Blob,
  backBlob: Blob | null = null,
  frontFileName: string = "card_front.jpg",
  backFileName?: string | null
): Promise<string> {
  const db = await openDB();
  const id = generateUUID();

  const item: OfflineQueuedJob = {
    id,
    timestamp: Date.now(),
    frontBlob,
    backBlob,
    frontFileName,
    backFileName: backBlob ? (backFileName || "card_back.jpg") : null,
    status: "queued",
    retryCount: 0,
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.add(item);

    req.onsuccess = () => resolve(id);
    req.onerror = () => reject(req.error || new Error("Failed to save card offline"));
    tx.oncomplete = () => db.close();
  });
}

/**
 * Returns all queued jobs waiting to be uploaded, sorted by timestamp ascending (FIFO).
 */
export async function getOfflineQueue(): Promise<OfflineQueuedJob[]> {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readonly");
    const store = tx.objectStore(STORE_NAME);
    const req = store.getAll();

    req.onsuccess = () => {
      const items: OfflineQueuedJob[] = (req.result || []).sort((a, b) => a.timestamp - b.timestamp);
      resolve(items);
    };
    req.onerror = () => reject(req.error || new Error("Failed to read offline queue"));
    tx.oncomplete = () => db.close();
  });
}

/**
 * Returns the count of jobs currently queued offline.
 */
export async function getOfflineQueueCount(): Promise<number> {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, "readonly");
      const store = tx.objectStore(STORE_NAME);
      const req = store.count();

      req.onsuccess = () => resolve(req.result || 0);
      req.onerror = () => resolve(0);
      tx.oncomplete = () => db.close();
    });
  } catch {
    return 0;
  }
}

/**
 * Removes a job from the offline queue once it has been uploaded successfully to the backend.
 */
export async function removeOfflineJob(id: string): Promise<void> {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const req = store.delete(id);

    req.onsuccess = () => resolve();
    req.onerror = () => reject(req.error || new Error("Failed to delete offline job"));
    tx.oncomplete = () => db.close();
  });
}

/**
 * Updates the status or retry counter of a queued job.
 */
export async function updateOfflineJob(
  id: string,
  updates: Partial<Pick<OfflineQueuedJob, "status" | "retryCount" | "lastError">>
): Promise<void> {
  const db = await openDB();

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, "readwrite");
    const store = tx.objectStore(STORE_NAME);
    const getReq = store.get(id);

    getReq.onsuccess = () => {
      const existing = getReq.result as OfflineQueuedJob | undefined;
      if (!existing) {
        resolve();
        return;
      }

      const updated = { ...existing, ...updates };
      const putReq = store.put(updated);
      putReq.onsuccess = () => resolve();
      putReq.onerror = () => reject(putReq.error || new Error("Failed to update offline job"));
    };

    getReq.onerror = () => reject(getReq.error || new Error("Failed to locate offline job"));
    tx.oncomplete = () => db.close();
  });
}
