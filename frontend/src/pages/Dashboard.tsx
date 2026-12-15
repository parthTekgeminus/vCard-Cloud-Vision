import { useState } from "react";
import { Link } from "react-router-dom";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ContactRound,
  ScanLine,
  CalendarDays,
  CircleCheck,
  AlertTriangle,
  Bell,
  ChevronRight,
  Trash2,
  RefreshCw,
  Plus,
  Clock,
  Inbox,
  CloudOff,
} from "lucide-react";
import { motion } from "framer-motion";
import { toast } from "sonner";
import { Stagger, Rise, CountUp } from "@/components/bizscan-motion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useScanMenu } from "@/components/AppShell";
import { CardRow } from "@/components/CardRow";
import { useAuth } from "@/context/AuthContext";
import { useOfflineSync } from "@/hooks/useOfflineSync";
import { getDashboardStats, deleteCardJob, retryCardJob } from "@/api";
import type { CardJob } from "@/types";

export default function Dashboard() {
  const openScan = useScanMenu();
  const { user } = useAuth();
  const { isOnline, offlineCount } = useOfflineSync();
  const queryClient = useQueryClient();
  const [confirmDeleteJobId, setConfirmDeleteJobId] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);

  const {
    data: stats,
    isPending,
    error,
  } = useQuery({
    queryKey: ["dashboard"],
    queryFn: getDashboardStats,
    refetchInterval: 5000,
  });

  async function removeJob(id: string) {
    setDeleting(true);
    try {
      await deleteCardJob(id);
      setConfirmDeleteJobId(null);
      queryClient.invalidateQueries();
      toast.success("Scan deleted");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Could not delete scan");
    } finally {
      setDeleting(false);
    }
  }

  async function retryJob(id: string) {
    try {
      await retryCardJob(id);
      queryClient.invalidateQueries();
      toast.success("Scan queued for retry");
    } catch (err) {
      queryClient.invalidateQueries();
      toast.error(err instanceof Error ? err.message : "Scan could not be retried");
    }
  }

  function renderJobRow(j: CardJob) {
    const thumb = j.draft_contact?.source?.front_image_url;
    const title =
      j.draft_contact?.person?.display_name ||
      j.draft_contact?.organization?.name ||
      "Business Card";
    const subtitle =
      j.status === "failed"
        ? j.warnings?.[0]?.message || j.error || "Processing failed"
        : j.status === "review_required"
          ? "Ready for review"
          : "Processing in background…";

    return (
      <article className="row" key={j.job_id}>
        {thumb ? (
          <img className="thumb" src={thumb} alt="Scanned business card" />
        ) : (
          <div className="avatar">
            <ScanLine />
          </div>
        )}
        <Link className="row-info" to={`/review/${j.job_id}`}>
          <h3>{title}</h3>
          <p className={`muted ${j.status === "failed" ? "clamp-2" : ""}`}>{subtitle}</p>
        </Link>
        <div className="row-actions">
          {j.status === "failed" && (
            <Button
              type="button"
              size="icon"
              variant="ghost"
              onClick={() => retryJob(j.job_id)}
              title="Retry scan"
              aria-label="Retry scan"
            >
              <RefreshCw />
            </Button>
          )}
          <Button
            type="button"
            size="icon"
            variant="ghost"
            onClick={() => setConfirmDeleteJobId(j.job_id)}
            title="Delete scan"
            aria-label="Delete scan"
          >
            <Trash2 />
          </Button>
          <Link className="row-chevron" to={`/review/${j.job_id}`} aria-label="Review card">
            <ChevronRight className="size-4" />
          </Link>
        </div>
      </article>
    );
  }

  const jobs = stats?.pending_jobs || [];
  const review = jobs.filter((j) => j.status === "review_required");
  const failed = jobs.filter((j) => j.status === "failed");
  const pending = jobs.filter(
    (j) => !["failed", "review_required", "completed", "approved"].includes(j.status),
  );

  const rawName = user?.full_name?.trim() || "";
  const firstName = /^User \d{4}$/i.test(rawName) ? "" : rawName.split(" ")[0] || "";
  const hour = new Date().getHours();
  const greeting = hour < 12 ? "Good morning" : hour < 17 ? "Good afternoon" : "Good evening";
  const today = new Date().toLocaleDateString(undefined, {
    weekday: "long",
    day: "numeric",
    month: "long",
  });

  const statCards = [
    {
      title: "Total Contacts",
      value: stats?.total_contacts ?? 0,
      Icon: ContactRound,
      tone: "primary",
    },
    {
      title: "Total Scans",
      value: stats?.total_scans ?? 0,
      Icon: ScanLine,
      tone: "crimson",
    },
    {
      title: "Scans Today",
      value: stats?.scans_today ?? 0,
      Icon: CalendarDays,
      tone: "success",
    },
    {
      title: "Needs Review",
      value: stats?.review_required_count ?? 0,
      Icon: Bell,
      tone: "warning",
    },
  ];

  return (
    <main className="page wide">
      <Stagger>
        <Rise>
          <section className="hero">
            <span className="accent-bars" aria-hidden="true">
              <motion.span
                className="bar-blue"
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }}
              />
              <motion.span
                className="bar-red"
                initial={{ scaleY: 0 }}
                animate={{ scaleY: 1 }}
                transition={{ duration: 0.6, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
              />
            </span>

            <div className="hero-text">
              <p className="hero-eyebrow">{today}</p>
              <h1>
                {greeting}
                {firstName ? `, ${firstName}` : ""}
              </h1>
              <p className="hero-sub">
                Scan a business card and BizScan turns it into a saved contact.
              </p>
              <div className="hero-actions">
                <button type="button" className="hero-btn" onClick={openScan}>
                  <ScanLine />
                  Scan a card
                </button>
                <Link to="/contacts/new" className="hero-btn ghost">
                  <Plus />
                  Add manually
                </Link>
              </div>
            </div>

            <div className="hero-chip">
              {!isOnline ? (
                <>
                  <CloudOff />
                  Offline
                </>
              ) : offlineCount > 0 ? (
                <>
                  <Clock />
                  {offlineCount} queued
                </>
              ) : (
                <>
                  <CircleCheck />
                  All synced
                </>
              )}
            </div>
          </section>
        </Rise>

        {error && (
          <p className="error-notice" role="alert">
            {error instanceof Error ? error.message : "Could not load dashboard"}
          </p>
        )}

        <Rise>
          <div className="stat-grid">
            {statCards.map(({ title, value, Icon, tone }) => (
              <div className="stat" key={title}>
                <span className={`icon-tile tone-${tone}`}>
                  <Icon />
                </span>
                <div>
                  <strong>{isPending ? "—" : <CountUp value={value} />}</strong>
                  <p className="stat-label">{title}</p>
                </div>
              </div>
            ))}
          </div>
        </Rise>

        <div className="dash-grid">
          <div className="dash-col">
            <Rise>
              <section className="panel">
                <div className="panel-head">
                  <h2>
                    <Bell />
                    Review Required
                  </h2>
                  <span className="count-badge">{stats?.review_required_count ?? 0}</span>
                </div>
                {review.length ? (
                  review.map(renderJobRow)
                ) : (
                  <div className="empty">
                    <span className="icon-tile tone-success">
                      <CircleCheck />
                    </span>
                    <h3>All caught up!</h3>
                    <p>No cards waiting for review.</p>
                  </div>
                )}
              </section>
            </Rise>

            {pending.length > 0 && (
              <Rise>
                <section className="panel">
                  <div className="panel-head">
                    <h2>
                      <Clock />
                      Pending Scans
                    </h2>
                    <span className="count-badge">{pending.length}</span>
                  </div>
                  {pending.map(renderJobRow)}
                </section>
              </Rise>
            )}

            <Rise>
              <section className="panel">
                <div className="panel-head">
                  <h2>
                    <AlertTriangle />
                    Failed Scans
                  </h2>
                  <span className="count-badge">{stats?.failed_count ?? 0}</span>
                </div>
                {failed.length ? (
                  failed.map(renderJobRow)
                ) : (
                  <div className="empty">
                    <span className="icon-tile tone-muted">
                      <ScanLine />
                    </span>
                    <h3>No failed scans</h3>
                    <p>Your failed scans will appear here.</p>
                  </div>
                )}
              </section>
            </Rise>
          </div>

          <Rise>
            <section className="panel">
              <div className="panel-head">
                <h2>
                  <ContactRound />
                  Recent Contacts
                </h2>
                <Button asChild variant="link" size="sm">
                  <Link to="/cards">
                    View all
                    <ChevronRight />
                  </Link>
                </Button>
              </div>
              {stats?.recent_contacts?.length ? (
                stats.recent_contacts.map((c) => <CardRow contact={c} key={c.contact_id} />)
              ) : (
                <div className="empty">
                  <span className="icon-tile tone-primary">
                    <Inbox />
                  </span>
                  <h3>No contacts yet</h3>
                  <p>Your new connections will appear here.</p>
                </div>
              )}
            </section>
          </Rise>
        </div>
      </Stagger>

      <Dialog
        open={Boolean(confirmDeleteJobId)}
        onOpenChange={(open) => !open && !deleting && setConfirmDeleteJobId(null)}
      >
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete this scan?</DialogTitle>
            <DialogDescription>
              This removes the scanned job and its extracted draft permanently.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deleting}
              onClick={() => setConfirmDeleteJobId(null)}
              autoFocus
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deleting}
              onClick={() => confirmDeleteJobId && void removeJob(confirmDeleteJobId)}
            >
              {deleting ? "Deleting…" : "Delete Scan"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
