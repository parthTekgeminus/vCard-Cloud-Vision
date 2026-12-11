import { useState } from "react";
import { ArrowRight, PartyPopper } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";

/** Asks a newly signed-in user for their name once if none is configured yet. */
export function NamePrompt() {
  const { user, isAuthenticated, updateProfile } = useAuth();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const currentName = user?.full_name?.trim() || "";
  const isPlaceholder = !currentName || /^User \d{4}$/i.test(currentName);
  const open = isAuthenticated && Boolean(user) && isPlaceholder;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setError("");
    try {
      await updateProfile(trimmed);
    } catch (err) {
      setError(err instanceof Error ? err.message : "We couldn't save your name. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open}>
      <DialogContent
        className="max-w-[calc(100vw-2rem)] rounded-lg sm:max-w-md [&>button]:hidden"
        onEscapeKeyDown={(e) => e.preventDefault()}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogHeader>
          <span className="icon-tile lg tone-primary welcome-icon">
            <PartyPopper />
          </span>
          <DialogTitle>What's your name?</DialogTitle>
          <DialogDescription>You're signed in. Tell us what to call you.</DialogDescription>
        </DialogHeader>
        <form onSubmit={save}>
          <div className="field">
            <label htmlFor="welcome-name">Full name</label>
            <input
              id="welcome-name"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              required
              autoFocus
              autoComplete="name"
            />
          </div>
          {error && (
            <p className="error-notice" role="alert">
              {error}
            </p>
          )}
          <Button className="w-full" disabled={busy || !name.trim()}>
            {busy ? "Saving…" : "Continue"}
            <ArrowRight />
          </Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
