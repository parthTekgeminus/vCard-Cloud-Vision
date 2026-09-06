import { useState, useEffect, useCallback, useRef } from "react";
import { getOfflineQueueCount } from "../services/offlineQueue";
import { drainOfflineQueue, notifyQueueChanged } from "../services/syncEngine";

export interface OfflineSyncState {
  isOnline: boolean;
  offlineCount: number;
  isSyncing: boolean;
  syncNow: () => Promise<void>;
}

export function useOfflineSync(): OfflineSyncState {
  const [isOnline, setIsOnline] = useState<boolean>(() => {
    return typeof navigator !== "undefined" ? navigator.onLine : true;
  });
  const [offlineCount, setOfflineCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const syncingRef = useRef(false);

  const refreshCount = useCallback(async () => {
    try {
      const count = await getOfflineQueueCount();
      setOfflineCount(count);
      return count;
    } catch {
      return 0;
    }
  }, []);

  const syncNow = useCallback(async () => {
    if (syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    setIsSyncing(true);

    try {
      await drainOfflineQueue();
    } finally {
      await refreshCount();
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, [refreshCount]);

  useEffect(() => {
    // Initial load of queue count
    refreshCount().then((count) => {
      if (count > 0 && navigator.onLine) {
        syncNow();
      }
    });

    const handleOnline = () => {
      setIsOnline(true);
      syncNow();
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    const handleQueueChanged = (e: Event) => {
      const customEvent = e as CustomEvent<{ count?: number }>;
      if (typeof customEvent.detail?.count === "number") {
        setOfflineCount(customEvent.detail.count);
      } else {
        refreshCount();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshCount().then((count) => {
          if (count > 0 && navigator.onLine) {
            syncNow();
          }
        });
      }
    };

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("offline-queue-changed", handleQueueChanged);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("offline-queue-changed", handleQueueChanged);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshCount, syncNow]);

  return {
    isOnline,
    offlineCount,
    isSyncing,
    syncNow,
  };
}
