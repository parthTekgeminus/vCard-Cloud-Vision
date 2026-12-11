/**
 * Background Synchronization Engine for PWA Offline Card Jobs
 * Sequentially drains the IndexedDB outbox queue and uploads jobs to the backend API.
 */

import { getOfflineQueue, removeOfflineJob, updateOfflineJob, getOfflineQueueCount } from "./offlineQueue";
import { createCardJob } from "../api";

let isSyncInProgress = false;

export interface SyncResult {
  syncedCount: number;
  remainingCount: number;
  interrupted: boolean;
}

/**
 * Dispatches a global event so React components can update badges/counts reactively.
 */
export function notifyQueueChanged(count?: number) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("offline-queue-changed", { detail: { count } }));
}

/**
 * Drains the offline outbox queue in sequential FIFO order.
 * Returns the count of successfully synced jobs.
 */
export async function drainOfflineQueue(
  onProgress?: (synced: number, total: number) => void,
  userId?: string,
): Promise<SyncResult> {
  if (isSyncInProgress) {
    const currentCount = await getOfflineQueueCount(userId);
    return { syncedCount: 0, remainingCount: currentCount, interrupted: false };
  }

  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const currentCount = await getOfflineQueueCount(userId);
    return { syncedCount: 0, remainingCount: currentCount, interrupted: true };
  }

  isSyncInProgress = true;
  let syncedCount = 0;
  let interrupted = false;

  try {
    const queue = await getOfflineQueue(userId);
    const total = queue.length;

    if (total === 0) {
      notifyQueueChanged(0);
      return { syncedCount: 0, remainingCount: 0, interrupted: false };
    }

    for (let i = 0; i < queue.length; i++) {
      // If network disconnected mid-drain, halt and preserve remaining jobs
      if (typeof navigator !== "undefined" && !navigator.onLine) {
        interrupted = true;
        break;
      }

      const item = queue[i];

      try {
        await updateOfflineJob(item.id, { status: "uploading" });

        // Convert stored binary Blobs back into standard Files
        const frontFile = new File(
          [item.frontBlob],
          item.frontFileName || "card_front.jpg",
          { type: item.frontBlob.type || "image/jpeg" }
        );

        const filesToUpload: File[] = [frontFile];
        if (item.backBlob) {
          const backFile = new File(
            [item.backBlob],
            item.backFileName || "card_back.jpg",
            { type: item.backBlob.type || "image/jpeg" }
          );
          filesToUpload.push(backFile);
        }

        // Upload to cloud backend API
        await createCardJob(filesToUpload);

        // Upload succeeded — remove from IndexedDB
        await removeOfflineJob(item.id);
        syncedCount++;

        if (onProgress) {
          onProgress(syncedCount, total);
        }
      } catch (err: any) {
        console.warn(`[SyncEngine] Upload failed for offline job ${item.id}:`, err);
        await updateOfflineJob(item.id, {
          status: "failed",
          retryCount: (item.retryCount || 0) + 1,
          lastError: err?.message || "Network upload error",
        });

        // If it's a network disconnection error, stop draining until connection returns
        if (!navigator.onLine || err?.message?.includes("fetch") || err?.message?.includes("Network")) {
          interrupted = true;
          break;
        }
      }
    }

    const remainingCount = await getOfflineQueueCount(userId);
    notifyQueueChanged(remainingCount);
    if (syncedCount > 0 && typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("bizscan:synced", { detail: { syncedCount } }));
    }

    return { syncedCount, remainingCount, interrupted };
  } finally {
    isSyncInProgress = false;
  }
}
