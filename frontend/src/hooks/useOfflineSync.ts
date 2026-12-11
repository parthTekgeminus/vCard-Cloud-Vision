import { useState, useEffect, useCallback, useRef } from "react";
import { getOfflineQueueCount } from "@/services/offlineQueue";
import { drainOfflineQueue } from "@/services/syncEngine";
import { useAuth } from "@/context/AuthContext";

export interface OfflineSyncState {
  isOnline: boolean;
  offlineCount: number;
  isSyncing: boolean;
  syncNow: () => Promise<void>;
}

export function useOfflineSync(): OfflineSyncState {
  const { user } = useAuth();
  const userId = user?.id;
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== "undefined" ? navigator.onLine : true,
  );
  const [offlineCount, setOfflineCount] = useState<number>(0);
  const [isSyncing, setIsSyncing] = useState<boolean>(false);
  const syncingRef = useRef(false);

  const refreshCount = useCallback(async () => {
    try {
      const count = await getOfflineQueueCount(userId);
      setOfflineCount(count);
      return count;
    } catch {
      return 0;
    }
  }, [userId]);

  const syncNow = useCallback(async () => {
    if (!userId || syncingRef.current || !navigator.onLine) return;
    syncingRef.current = true;
    setIsSyncing(true);

    try {
      await drainOfflineQueue(undefined, userId);
    } finally {
      await refreshCount();
      syncingRef.current = false;
      setIsSyncing(false);
    }
  }, [refreshCount, userId]);

  useEffect(() => {
    refreshCount().then((count) => {
      if (count > 0 && navigator.onLine && userId) {
        void syncNow();
      }
    });

    const handleOnline = () => {
      setIsOnline(true);
      void syncNow();
    };

    const handleOffline = () => {
      setIsOnline(false);
    };

    const handleQueueChanged = (e: Event) => {
      const customEvent = e as CustomEvent<{ count?: number }>;
      if (typeof customEvent.detail?.count === "number") {
        setOfflineCount(customEvent.detail.count);
      } else {
        void refreshCount();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        refreshCount().then((count) => {
          if (count > 0 && navigator.onLine && userId) {
            void syncNow();
          }
        });
      }
    };

    const interval = setInterval(() => {
      if (navigator.onLine && userId) {
        void syncNow();
      }
    }, 30000);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    window.addEventListener("offline-queue-changed", handleQueueChanged);
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      clearInterval(interval);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("offline-queue-changed", handleQueueChanged);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [refreshCount, syncNow, userId]);

  return {
    isOnline,
    offlineCount,
    isSyncing,
    syncNow,
  };
}
