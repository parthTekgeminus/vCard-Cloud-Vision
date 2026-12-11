import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useOfflineSync } from "@/hooks/useOfflineSync";
import { toast } from "sonner";

/** Shows device outbox/offline status and keeps React Query synchronized when outbox items upload. */
export function OfflineSync() {
  const { isOnline, offlineCount, isSyncing } = useOfflineSync();
  const queryClient = useQueryClient();

  useEffect(() => {
    const onSynced = (e: Event) => {
      const detail = (e as CustomEvent<{ syncedCount?: number }>).detail;
      queryClient.invalidateQueries();
      if (detail?.syncedCount) {
        toast.success(
          `Synced ${detail.syncedCount} offline ${detail.syncedCount === 1 ? "card" : "cards"}`,
        );
      }
    };
    window.addEventListener("bizscan:synced", onSynced);
    return () => window.removeEventListener("bizscan:synced", onSynced);
  }, [queryClient]);

  if (isOnline && offlineCount === 0) return null;

  return (
    <div className="offline-banner" role="status" aria-live="polite">
      {!isOnline ? "Offline Mode" : isSyncing ? "Syncing" : "Outbox"}
      {offlineCount > 0
        ? ` · ${offlineCount} ${offlineCount === 1 ? "card" : "cards"} stored on this device`
        : " · Scans will save locally until you’re back online"}
    </div>
  );
}
