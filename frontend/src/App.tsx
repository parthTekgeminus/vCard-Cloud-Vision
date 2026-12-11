import { Outlet, Navigate, useLocation } from "react-router-dom";
import { useAuth } from "@/context/AuthContext";
import { AppShell } from "@/components/AppShell";

export default function App() {
  const location = useLocation();
  const { isAuthenticated, isLoading } = useAuth();

  if (isLoading) {
    return (
      <div className="loading-page">
        <div className="spinner" />
        <p className="muted">Loading application…</p>
      </div>
    );
  }

  const isDevAuthBypass =
    import.meta.env.VITE_DEV_AUTH_BYPASS === "true" ||
    import.meta.env.DEV_AUTH_BYPASS === "true";

  if (!isAuthenticated && !isDevAuthBypass) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  return (
    <AppShell>
      <Outlet />
    </AppShell>
  );
}
