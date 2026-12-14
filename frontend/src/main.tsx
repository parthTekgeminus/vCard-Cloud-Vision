import React, {useLayoutEffect} from "react";
import ReactDOM from "react-dom/client";
import { 
  BrowserRouter, 
  Routes, 
  Route, 
  Navigate, 
  Link,
  useLocation,
} from "react-router-dom";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Toaster } from "sonner";
import { registerSW } from "virtual:pwa-register";

import App from "@/App";
import Dashboard from "@/pages/Dashboard";
import Capture from "@/pages/Capture";
import Contacts from "@/pages/Contacts";
import Editor from "@/pages/Editor";
import Account from "@/pages/Account";
import { Login } from "@/pages/auth/Login";
import { AuthProvider } from "@/context/AuthContext";
import { OfflineSync } from "@/components/OfflineSync";
import { NamePrompt } from "@/components/NamePrompt";
import "@/index.css";

if ("serviceWorker" in navigator) {
  registerSW({ immediate: true });
}

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 10_000,
      retry: 1,
    },
  },
});

function NotFoundPage() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">
          Page not found
        </h2>
        <p className="mt-2 text-sm text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

["gesturestart", "gesturechange", "gestureend"].forEach((type) =>
  document.addEventListener(type, (e) => e.preventDefault(), {
    passive: false,
  }),
);

window.addEventListener(
  "wheel",
  (e) => {
    if (e.ctrlKey) e.preventDefault();
  },
  { passive: false },
);

function ScrollToTop() {
  const { pathname } = useLocation();
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
    document.documentElement.scrollTop = 0;
    document.body.scrollTop = 0;
  }, [pathname]);
  return null;
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <BrowserRouter basename="/">
          <ScrollToTop />
          <OfflineSync />
          <NamePrompt />
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Login signup />} />

            <Route element={<App />}>
              <Route index element={<Dashboard />} />
              <Route
                path="cards"
                element={<Contacts key="cards" filter="all" />}
              />
              <Route
                path="contacts"
                element={<Navigate to="/cards" replace />}
              />
              <Route
                path="contacts/new"
                element={<Editor key="contact-new" />}
              />
              <Route
                path="contacts/:contactId"
                element={<Editor key="contact-edit" />}
              />
              <Route
                path="starred"
                element={<Contacts key="starred" filter="starred" />}
              />
              <Route path="account" element={<Account />} />
              <Route
                path="settings"
                element={<Navigate to="/account" replace />}
              />
              <Route path="dashboard" element={<Navigate to="/" replace />} />
              <Route path="scan" element={<Capture />} />
              <Route
                path="review/:jobId"
                element={<Editor key="job-review" review />}
              />
            </Route>

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
          <Toaster richColors position="top-center" />
        </BrowserRouter>
      </AuthProvider>
    </QueryClientProvider>
  </React.StrictMode>,
);
