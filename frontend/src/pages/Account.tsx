import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import {
  LogOut,
  Save,
  Trash2,
  ShieldCheck,
  BadgeCheck,
  UserRound,
  TriangleAlert,
} from "lucide-react";
import { toast } from "sonner";
import { Stagger, Rise } from "@/components/bizscan-motion";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useAuth } from "@/context/AuthContext";

export default function Account() {
  const { user, updateProfile, logout, deleteAccount } = useAuth();
  const navigate = useNavigate();

  const [name, setName] = useState(user?.full_name || "");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  useEffect(() => {
    setName(user?.full_name || "");
  }, [user]);

  const displayPhone = user?.phone
    ? user.phone.startsWith("+")
      ? user.phone
      : `+${user.phone}`
    : "";

  async function save(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    setBusy(true);
    setMessage("");
    try {
      await updateProfile(trimmed);
      toast.success("Profile updated");
      setMessage("Profile updated successfully.");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to save profile",
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleLogout() {
    await logout();
    navigate("/login", { replace: true });
  }

  async function handleDeleteUser() {
    setBusy(true);
    try {
      await deleteAccount();
      setConfirmDeleteOpen(false);
      navigate("/login", { replace: true });
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Unable to delete account",
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="page wide">
      <Stagger>
        <Rise>
          <section className="profile-hero">
            <div className="profile-band" aria-hidden="true">
              <div className="flex justify-end items-start">
                <Button
                  className="mt-2 bg-transparent text-white hover:bg-transparent"
                  type="button"
                  onClick={handleLogout}
                >
                  <LogOut />
                  Sign Out
                </Button>
              </div>
              <span className="accent-bars">
                <span className="bar-blue" />
                <span className="bar-red" />
              </span>
            </div>

            <div className="profile-body">
              <div className="avatar avatar-xl">
                {(name || "U").slice(0, 2).toUpperCase()}
              </div>
              <div className="profile-id">
                <h1>{name || "Your Account"}</h1>
                <p className="muted">Signed in with WhatsApp</p>
              </div>
              <span className="status-chip">
                <BadgeCheck />
                Verified
              </span>
            </div>
          </section>
        </Rise>

        <div className="account-grid">
          <Rise>
            <section className="panel">
              <div className="panel-head">
                <h2>
                  <UserRound />
                  Profile
                </h2>
              </div>
              <form onSubmit={save}>
                <div className="field">
                  <label htmlFor="profile-name">Full Name</label>
                  <input
                    id="profile-name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    maxLength={120}
                    required
                  />
                </div>
                <div className="field">
                  <label htmlFor="profile-phone">Phone Number</label>
                  <input
                    id="profile-phone"
                    type="tel"
                    value={displayPhone}
                    readOnly
                    disabled
                    aria-describedby="profile-phone-note"
                  />
                  <p id="profile-phone-note" className="field-note">
                    <ShieldCheck />
                    Verified on WhatsApp. This is the number you sign in with.
                  </p>
                </div>
                {message && (
                  <p className="info-notice" role="status">
                    {message}
                  </p>
                )}
                <div className="flex justify-between">
                  <Button 
                    type="submit" 
                    className="w-auto mt-1 [] hover:bg-red-600" 
                    disabled={busy}
                  >
                    <Save />
                    {busy ? "Saving..." : "Save Changes"}
                  </Button>

                  <Button
                    type="button"
                    onClick={() => setConfirmDeleteOpen(true)}
                    disabled={busy}
                    aria-label="Delete account"
                    className="w-auto mt-1 bg-red-500 hover:bg-red-600"
                  >
                    <Trash2 />
                    {busy ? "Deleting..." : "Delete Account"}
                  </Button>
                </div>
              </form>
            </section>
          </Rise>
        </div>
      </Stagger>

      <Dialog
        open={confirmDeleteOpen}
        onOpenChange={(open) => !busy && setConfirmDeleteOpen(open)}
      >
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Delete account?</DialogTitle>
            <DialogDescription>
              Permanently delete your BizScan account and all your business
              cards? This cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setConfirmDeleteOpen(false)}
              autoFocus
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={busy}
              onClick={handleDeleteUser}
            >
              {busy ? "Deleting…" : "Delete Account"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </main>
  );
}
