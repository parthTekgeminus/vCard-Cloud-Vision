import { useState, useEffect, useRef } from "react";
import { Outlet, NavLink, useLocation, useNavigate, Navigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "./context/AuthContext";

type ScanAction = "camera" | "upload";

export default function App() {
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useAuth();

  // Hidden native file input refs for iOS direct trusted gesture invocation
  const uploadInputRef = useRef<HTMLInputElement>(null);

  // Close scan menu on route change
  useEffect(() => {
    setScanMenuOpen(false);
  }, [location]);

  if (isLoading) {
    return (
      <div style={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '100vh', color: 'var(--text-secondary)' }}>
        <div className="spinner" />
      </div>
    );
  }

  if (!isAuthenticated) {
    return <Navigate to="/login" replace state={{ from: location }} />;
  }

  const handleSelectAction = (action: ScanAction) => {
    setScanMenuOpen(false);

    if (action === "camera") {
      navigate("/scan", { state: { mode: "camera" } });
    } else {
      uploadInputRef.current?.click();
    }
  };

  const handleUploadSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const rawFiles = Array.from(e.target.files || []);
    if (rawFiles.length > 0) {
      // Allow at least 1 and at most 2 cards
      const files = rawFiles.slice(0, 2);
      navigate('/scan', { state: { mode: "upload", uploadedFiles: files } });
    }
    e.target.value = "";
  };

  const isOnScanRoute = location.pathname === '/scan';

  return (
    <div className="app-layout">
      {/* Top Bar — hidden on full-screen scanner */}
      {!isOnScanRoute && (
        <header className="app-top-bar">
          <div className="nav-logos-container">
            <div className="top-bar-badge">
              <i className="fa-solid fa-id-card"></i>
              BizScan
            </div>
            <div className="nav-partner-logos">
              <img src={`${import.meta.env.BASE_URL}jsgif.png`} alt="JSGIF" className="nav-logo-image jsgif-logo" />
              <div className="logo-divider"></div>
              <img src={`${import.meta.env.BASE_URL}jsgbnf.png`} alt="JSGBNF" className="nav-logo-image jsgbnf-logo" />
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
        {scanMenuOpen && (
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
              }}
            >
              <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                <div style={{ textAlign: 'center', marginBottom: '4px' }}>
                  <h3 style={{ fontSize: '1.15rem', fontWeight: 800, margin: 0, color: 'var(--text-primary, #111827)' }}>
                    Scan Business Cards
                  </h3>
                  <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary, #6b7280)', margin: '4px 0 0' }}>
                    Choose camera capture or upload files
                  </p>
                </div>

                {/* Option 1: Camera */}
                <button
                  type="button"
                  onClick={() => handleSelectAction('camera')}
                  style={{
                    background: 'var(--bg-secondary, #f8fafc)',
                    borderRadius: '16px',
                    padding: '16px',
                    border: '1.5px solid var(--border-color, #e2e8f0)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.2s'
                  }}
                  onMouseOver={e => { e.currentTarget.style.borderColor = 'var(--accent, #FACE1D)'; e.currentTarget.style.background = '#ffffff'; }}
                  onMouseOut={e => { e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)'; e.currentTarget.style.background = 'var(--bg-secondary, #f8fafc)'; }}
                >
                  <div style={{ width: '46px', height: '46px', borderRadius: '14px', background: 'linear-gradient(135deg, var(--accent, #FACE1D), #f59e0b)', color: '#78350f', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.3rem', flexShrink: 0, boxShadow: '0 4px 12px rgba(250, 206, 29, 0.3)' }}>
                    <i className="fa-solid fa-camera"></i>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '15.5px', fontWeight: 800, color: 'var(--text-primary, #111827)' }}>
                      Camera
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary, #6b7280)' }}>
                      Snap 1 photo (Single) or 2 photos (Double-sided)
                    </div>
                  </div>
                  <i className="fa-solid fa-chevron-right" style={{ color: '#94a3b8', fontSize: '12px' }} />
                </button>

                {/* Option 2: Upload */}
                <button
                  type="button"
                  onClick={() => handleSelectAction('upload')}
                  style={{
                    background: 'var(--bg-secondary, #f8fafc)',
                    borderRadius: '16px',
                    padding: '16px',
                    border: '1.5px solid var(--border-color, #e2e8f0)',
                    display: 'flex',
                    alignItems: 'center',
                    gap: '14px',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'all 0.2s'
                  }}
                  onMouseOver={e => { e.currentTarget.style.borderColor = 'var(--accent-secondary, #7c3aed)'; e.currentTarget.style.background = '#ffffff'; }}
                  onMouseOut={e => { e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)'; e.currentTarget.style.background = 'var(--bg-secondary, #f8fafc)'; }}
                >
                  <div style={{ width: '46px', height: '46px', borderRadius: '14px', background: 'rgba(124, 58, 237, 0.12)', color: '#7c3aed', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.3rem', flexShrink: 0 }}>
                    <i className="fa-solid fa-images"></i>
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: '15.5px', fontWeight: 800, color: 'var(--text-primary, #111827)' }}>
                      Upload
                    </div>
                    <div style={{ fontSize: '12px', color: 'var(--text-secondary, #6b7280)' }}>
                      Upload 1 (Single) or 2 images (Double-sided)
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

      {/* Center Floating Action Button — hidden on scanner */}
      {!isOnScanRoute && (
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
      )}

      {/* Bottom Tab Bar — hidden on scanner */}
      {!isOnScanRoute && (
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
      )}
    </div>
  );
}