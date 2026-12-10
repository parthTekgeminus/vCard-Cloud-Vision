import { useState, useEffect, useRef } from "react";
import { Outlet, NavLink, useLocation, useNavigate, Navigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "./context/AuthContext";
import { useOfflineSync } from "./hooks/useOfflineSync";

type ScanAction = "camera" | "upload";

export default function App() {
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const [uploadToastVisible, setUploadToastVisible] = useState(false);
  const { isOnline, offlineCount } = useOfflineSync();

  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useAuth();

  // Hidden native file input refs for iOS direct trusted gesture invocation
  const uploadInputRef = useRef<HTMLInputElement>(null);
  const [isActionPending, setIsActionPending] = useState(false);

  // Close scan menu on route change
  useEffect(() => {
    setScanMenuOpen(false);
    setIsActionPending(false);
  }, [location]);

  // Allow other components to trigger the scan menu
  useEffect(() => {
    const handleOpenScan = () => {
      setScanMenuOpen(true);
    };
    window.addEventListener("bizscan:open-scan-menu", handleOpenScan);
    return () => window.removeEventListener("bizscan:open-scan-menu", handleOpenScan);
  }, []);

  if (isLoading) {
    return (
      <div className="app-loading">
        <div className="spinner" />
        <p>Loading application...</p>
      </div>
    );
  }

  const isDevAuthBypass =
    import.meta.env.VITE_DEV_AUTH_BYPASS === "true" ||
    import.meta.env.DEV_AUTH_BYPASS === "true";

  if (!isAuthenticated && !isDevAuthBypass) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  const handleSelectAction = (action: ScanAction) => {
    if (isActionPending) return;
    setIsActionPending(true);
    setScanMenuOpen(false);

    if (action === "camera") {
      navigate("/scan", { state: { mode: "camera" } });
    } else {
      // Show brief toast hint, then open file picker
      setUploadToastVisible(true);
      setTimeout(() => setUploadToastVisible(false), 3000);
      uploadInputRef.current?.click();
    }
    setTimeout(() => setIsActionPending(false), 600);
  };

  const handleUploadSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    setUploadToastVisible(false);
    const rawFiles = Array.from(e.target.files || []);
    if (rawFiles.length >= 1) {
      // Silently enforce max 2 images — take the first 2, ignore the rest
      const files = rawFiles.slice(0, 2);
      navigate('/scan', { state: { mode: "upload", uploadedFiles: files } });
    }
    e.target.value = "";
  };

  const isOnScanRoute = location.pathname === '/scan';

  return (
    <div className="app-layout">
      {/* Discreet Global Offline Banner */}
      <AnimatePresence>
        {!isOnline && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            style={{
              background: "#0f172a",
              color: "#ffffff",
              padding: "7px 16px",
              fontSize: "0.8rem",
              fontWeight: 700,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              borderBottom: "1px solid rgba(255, 255, 255, 0.12)",
              zIndex: 999,
              position: "sticky",
              top: 0,
              overflow: "hidden",
            }}
          >
            <i className="fa-solid fa-cloud-slash" style={{ color: "#f87171", fontSize: "0.85rem" }} />
            <span>
              Offline Mode {offlineCount > 0 ? `(${offlineCount} ${offlineCount === 1 ? "card" : "cards"} queued)` : "— Scans will be saved locally"}
            </span>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Top Bar — hidden on full-screen scanner */}
      {!isOnScanRoute && (
        <header className="app-top-bar">
          <div className="nav-logos-container">
            <div className="top-bar-badge">
              <i className="fa-solid fa-id-card"></i>
              BizScan
            </div>
            <div className="nav-partner-logos">
              <img src={`${import.meta.env.BASE_URL}Tekgeminus Logo.svg`} alt="TEKGEMINUS" className="nav-logo-image tekgeminus-logo" />
              <div className="logo-divider"></div>
              <img src={`${import.meta.env.BASE_URL}LMIA-logo.png`} alt="LMIA" className="nav-logo-image lmia-logo" />
            </div>
          </div>
        </header>
      )}

      {/* Main Content */}
      <main className={isOnScanRoute ? undefined : "app-main-content"}>
        <Outlet />
      </main>

      {/* Floating Action Button & Scan Menu Modal (Direct 2 Options: Camera & Upload) */}
      <AnimatePresence>
        {scanMenuOpen && !isOnScanRoute && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="user-menu-backdrop"
              onClick={() => setScanMenuOpen(false)}
              style={{ zIndex: 90, backdropFilter: 'blur(6px)', backgroundColor: 'rgba(0,0,0,0.45)' }}
            />
            <motion.div
              initial={{ opacity: 0, scale: 0.85, y: 30, x: '-50%' }}
              animate={{ opacity: 1, scale: 1, y: 0, x: '-50%' }}
              exit={{ opacity: 0, scale: 0.85, y: 30, x: '-50%' }}
              transition={{ type: 'spring', damping: 25, stiffness: 320 }}
              className="scan-menu-dropdown"
              style={{
                position: 'fixed',
                bottom: '100px',
                left: '50%',
                zIndex: 120,
                width: 'min(360px, 92vw)',
                background: '#ffffff',
                borderRadius: '24px',
                padding: '20px',
                boxShadow: '0 20px 40px -10px rgba(0,0,0,0.25), 0 10px 20px -5px rgba(0,0,0,0.1)',
                border: '1px solid var(--border-color, #e5e7eb)',
                pointerEvents: isActionPending ? 'none' : 'auto',
              }}
            >
              {/* Close Button (Cross Icon) */}
              <button
                type="button"
                onClick={() => setScanMenuOpen(false)}
                aria-label="Close"
                disabled={isActionPending}
                style={{
                  position: 'absolute',
                  top: '16px',
                  right: '16px',
                  width: '32px',
                  height: '32px',
                  borderRadius: '50%',
                  background: 'var(--bg-secondary, #f1f5f9)',
                  border: '1px solid var(--border-color, #e2e8f0)',
                  color: 'var(--text-secondary, #64748b)',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  cursor: 'pointer',
                  fontSize: '14px',
                  transition: 'all 0.15s ease',
                  zIndex: 2,
                }}
                onMouseOver={(e) => {
                  e.currentTarget.style.background = '#e2e8f0';
                  e.currentTarget.style.color = '#0f172a';
                }}
                onMouseOut={(e) => {
                  e.currentTarget.style.background = 'var(--bg-secondary, #f1f5f9)';
                  e.currentTarget.style.color = 'var(--text-secondary, #64748b)';
                }}
              >
                <i className="fa-solid fa-xmark" />
              </button>

              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ textAlign: 'center', marginBottom: '4px' }}>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0, color: 'var(--text-primary, #111827)' }}>
                    Scan Business Cards
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary, #6b7280)', margin: '4px 0 0' }}>
                    1 photo (Single-sided) or 2 photos (Double-sided)
                  </p>
                </div>

                {/* Option 1: Camera */}
                <button
                  type="button"
                  disabled={isActionPending}
                  onClick={() => handleSelectAction('camera')}
                  style={{
                    background: 'var(--bg-secondary, #f8fafc)',
                    borderRadius: '16px',
                    padding: '16px',
                    border: '1.5px solid var(--border-color, #e2e8f0)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    cursor: isActionPending ? 'default' : 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.2s',
                    opacity: isActionPending ? 0.7 : 1,
                  }}
                  onMouseOver={e => { if (!isActionPending) { e.currentTarget.style.borderColor = 'var(--accent, #4f4bc4)'; e.currentTarget.style.background = '#ffffff'; } }}
                  onMouseOut={e => { if (!isActionPending) { e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)'; e.currentTarget.style.background = 'var(--bg-secondary, #f8fafc)'; } }}
                >
                  <div style={{ width: '46px', height: '46px', borderRadius: '14px', background: 'linear-gradient(135deg, var(--accent, #4f4bc4), var(--accent-dark, #3b37a3))', color: 'var(--text-on-accent, #ffffff)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.3rem', flexShrink: 0, boxShadow: '0 4px 12px var(--accent-glow, rgba(79, 75, 196, 0.25))' }}>
                    <i className="fa-solid fa-camera"></i>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '15.5px', fontWeight: 800, color: 'var(--text-primary, #0f172a)' }}>
                      Camera
                    </div>
                  </div>
                  <i className="fa-solid fa-chevron-right" style={{ color: '#94a3b8', fontSize: '12px' }} />
                </button>

                {/* Option 2: Upload */}
                <button
                  type="button"
                  disabled={isActionPending}
                  onClick={() => handleSelectAction('upload')}
                  style={{
                    background: 'var(--bg-secondary, #f8fafc)',
                    borderRadius: '16px',
                    padding: '16px',
                    border: '1.5px solid var(--border-color, #e2e8f0)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    cursor: isActionPending ? 'default' : 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.2s',
                    opacity: isActionPending ? 0.7 : 1,
                  }}
                  onMouseOver={e => { if (!isActionPending) { e.currentTarget.style.borderColor = 'var(--accent-secondary, #a2333a)'; e.currentTarget.style.background = '#ffffff'; } }}
                  onMouseOut={e => { if (!isActionPending) { e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)'; e.currentTarget.style.background = 'var(--bg-secondary, #f8fafc)'; } }}
                >
                  <div style={{ width: '46px', height: '46px', borderRadius: '14px', background: 'var(--accent-secondary-glow, rgba(162, 51, 58, 0.14))', color: 'var(--accent-secondary, #a2333a)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.3rem', flexShrink: 0 }}>
                    <i className="fa-solid fa-images"></i>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '15.5px', fontWeight: 800, color: 'var(--text-primary, #111827)' }}>
                      Upload
                    </div>
                  </div>
                  <i className="fa-solid fa-chevron-right" style={{ color: '#94a3b8', fontSize: '12px' }} />
                </button>
              </div>
            </motion.div>
          </>
        )}
      </AnimatePresence>



      {/* Hidden input for direct upload gesture */}
      <input
        type="file"
        accept="image/*,image/heic,image/heif"
        multiple
        ref={uploadInputRef}
        onChange={handleUploadSelected}
        style={{ position: 'fixed', top: '-1000px', left: '-1000px', opacity: 0, pointerEvents: 'none' }}
      />

      {/* Bottom Navigation (Docked at bottom of flex layout) — hidden on scanner */}
      {!isOnScanRoute && (
        <div className="bottom-nav-wrapper">
          <div className="fab-container">
            <button
              type="button"
              className={`fab-button ${scanMenuOpen ? 'fab-open' : ''}`}
              onClick={() => setScanMenuOpen(!scanMenuOpen)}
              aria-label="New scan"
            >
              <i className={scanMenuOpen ? "fa-solid fa-xmark" : "fa-solid fa-qrcode"}></i>
            </button>
          </div>

          <nav className="bottom-tab-bar">
            <NavLink
              to="/"
              end
              className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
            >
              <i className="fa-solid fa-chart-pie"></i>
              <span className="tab-item-label">Dashboard</span>
            </NavLink>

            <NavLink
              to="/cards"
              className={({ isActive }) => `tab-item ${isActive || location.pathname.startsWith('/contacts') ? 'active' : ''}`}
            >
              <i className="fa-regular fa-id-badge"></i>
              <span className="tab-item-label">My Cards</span>
            </NavLink>

            <div className="tab-spacer" aria-hidden="true" />

            <NavLink
              to="/starred"
              className={({ isActive }) => `tab-item ${isActive ? 'active' : ''}`}
            >
              <i className="fa-solid fa-star"></i>
              <span className="tab-item-label">Starred</span>
            </NavLink>

            <NavLink
              to="/account"
              className={({ isActive }) => `tab-item ${isActive || location.pathname === '/settings' ? 'active' : ''}`}
            >
              <i className="fa-regular fa-user"></i>
              <span className="tab-item-label">Account</span>
            </NavLink>
          </nav>
        </div>
      )}
    </div>
  );
}