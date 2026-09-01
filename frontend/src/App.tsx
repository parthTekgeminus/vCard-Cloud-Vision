import { useState, useEffect, useRef } from "react";
import { Outlet, NavLink, useLocation, Navigate, useNavigate } from "react-router-dom";
import { AnimatePresence, motion } from "framer-motion";
import { useAuth } from "./context/AuthContext";

type SideType = "single" | "double";
type ScanAction = "camera" | "upload";

export default function App() {
  const [scanMenuOpen, setScanMenuOpen] = useState(false);
  const [selectedSideType, setSelectedSideType] = useState<SideType | null>(null);
  const location = useLocation();
  const navigate = useNavigate();
  const { isAuthenticated, isLoading } = useAuth();

  // Hidden native file input refs for iOS direct trusted gesture invocation
  const singleCameraInputRef = useRef<HTMLInputElement>(null);
  const doubleCameraInputRef = useRef<HTMLInputElement>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);

  // Close scan menu on route change
  useEffect(() => {
    setScanMenuOpen(false);
    setSelectedSideType(null);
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

  // Direct synchronous click for iOS / Mobile Safari trusted user gesture
  const handleSelectAction = (action: ScanAction) => {
    const sideType = selectedSideType || "single";
    setScanMenuOpen(false);
    setSelectedSideType(null);

    if (action === "camera") {
      if (sideType === "single") {
        singleCameraInputRef.current?.click();
      } else {
        doubleCameraInputRef.current?.click();
      }
    } else {
      galleryInputRef.current?.click();
    }
  };

  const handleSingleCameraSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      navigate('/scan', { state: { initialFile: files[0], sideType: "single" } });
    }
    e.target.value = "";
  };

  const handleDoubleCameraSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      navigate('/scan', { state: { initialFrontFile: files[0], sideType: "double" } });
    }
    e.target.value = "";
  };

  const handleGallerySelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      navigate('/scan', { state: { initialBatch: files, sideType: selectedSideType || "single" } });
    }
    e.target.value = "";
  };

  return (
    <div className="app-layout">
      {/* Top Bar */}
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

      {/* Main Content */}
      <main className="app-main-content">
        <Outlet />
      </main>

      {/* Floating Action Button & Scan Menu Modal */}
      <AnimatePresence>
        {scanMenuOpen && (
          <>
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.2 }}
              className="user-menu-backdrop"
              onClick={() => { setScanMenuOpen(false); setSelectedSideType(null); }}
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
              {!selectedSideType ? (
                /* Step 1: Choose Single-Sided Cards or Double-Sided Cards */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ textAlign: 'center', marginBottom: '6px' }}>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 800, margin: 0, color: 'var(--text-primary, #111827)' }}>
                      Select Card Type
                    </h3>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary, #6b7280)', margin: '4px 0 0' }}>
                      Do you have single-sided or double-sided cards?
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => setSelectedSideType('single')}
                    style={{
                      background: 'var(--bg-secondary, #f8fafc)',
                      borderRadius: '16px',
                      padding: '14px 16px',
                      border: '1.5px solid var(--border-color, #e2e8f0)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'all 0.2s'
                    }}
                    onMouseOver={e => { e.currentTarget.style.borderColor = '#10b981'; e.currentTarget.style.background = '#ffffff'; }}
                    onMouseOut={e => { e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)'; e.currentTarget.style.background = 'var(--bg-secondary, #f8fafc)'; }}
                  >
                    <div style={{ width: '40px', height: '40px', borderRadius: '12px', background: 'rgba(16, 185, 129, 0.12)', color: '#059669', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.1rem', flexShrink: 0 }}>
                      <i className="fa-regular fa-square"></i>
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '14.5px', fontWeight: 700, color: 'var(--text-primary, #111827)' }}>
                        Single-Sided Cards
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-secondary, #6b7280)' }}>
                        Front side only • Fast continuous scan
                      </div>
                    </div>
                    <i className="fa-solid fa-chevron-right" style={{ color: '#94a3b8', fontSize: '12px' }} />
                  </button>

                  <button
                    type="button"
                    onClick={() => setSelectedSideType('double')}
                    style={{
                      background: 'var(--bg-secondary, #f8fafc)',
                      borderRadius: '16px',
                      padding: '14px 16px',
                      border: '1.5px solid var(--border-color, #e2e8f0)',
                      display: 'flex',
                      alignItems: 'center',
                      gap: '12px',
                      cursor: 'pointer',
                      textAlign: 'left',
                      transition: 'all 0.2s'
                    }}
                    onMouseOver={e => { e.currentTarget.style.borderColor = 'var(--accent-secondary, #7c3aed)'; e.currentTarget.style.background = '#ffffff'; }}
                    onMouseOut={e => { e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)'; e.currentTarget.style.background = 'var(--bg-secondary, #f8fafc)'; }}
                  >
                    <div style={{ width: '40px', height: '40px', borderRadius: '12px', background: 'rgba(124, 58, 237, 0.12)', color: '#7c3aed', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.1rem', flexShrink: 0 }}>
                      <i className="fa-solid fa-clone"></i>
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '14.5px', fontWeight: 700, color: 'var(--text-primary, #111827)' }}>
                        Double-Sided Cards
                      </div>
                      <div style={{ fontSize: '11.5px', color: 'var(--text-secondary, #6b7280)' }}>
                        Front & Back sides • Full 2-sided capture
                      </div>
                    </div>
                    <i className="fa-solid fa-chevron-right" style={{ color: '#94a3b8', fontSize: '12px' }} />
                  </button>
                </div>
              ) : (
                /* Step 2: Choose Camera Scan or Upload from Files */
                <div style={{ display: 'flex', flexDirection: 'column', gap: '10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '4px' }}>
                    <button
                      type="button"
                      onClick={() => setSelectedSideType(null)}
                      style={{ background: 'none', border: 'none', color: 'var(--text-secondary, #6b7280)', cursor: 'pointer', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '4px', padding: '4px 0' }}
                    >
                      <i className="fa-solid fa-arrow-left"></i> Back
                    </button>
                    <span style={{ fontSize: '12px', fontWeight: 700, textTransform: 'uppercase', letterSpacing: '0.04em', color: selectedSideType === 'single' ? '#059669' : '#7c3aed' }}>
                      {selectedSideType === 'single' ? 'Single-Sided' : 'Double-Sided'}
                    </span>
                  </div>

                  <div style={{ textAlign: 'center', marginBottom: '6px' }}>
                    <h3 style={{ fontSize: '1.1rem', fontWeight: 800, margin: 0, color: 'var(--text-primary, #111827)' }}>
                      Choose Capture Method
                    </h3>
                    <p style={{ fontSize: '0.8rem', color: 'var(--text-secondary, #6b7280)', margin: '4px 0 0' }}>
                      How would you like to capture your cards?
                    </p>
                  </div>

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
                    onMouseOver={e => { e.currentTarget.style.borderColor = 'var(--accent-secondary, #7c3aed)'; e.currentTarget.style.background = '#ffffff'; }}
                    onMouseOut={e => { e.currentTarget.style.borderColor = 'var(--border-color, #e2e8f0)'; e.currentTarget.style.background = 'var(--bg-secondary, #f8fafc)'; }}
                  >
                    <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'linear-gradient(135deg, var(--accent, #facc15), #eab308)', color: '#78350f', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem', flexShrink: 0 }}>
                      <i className="fa-solid fa-camera"></i>
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary, #111827)' }}>
                        Camera Scan
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary, #6b7280)' }}>
                        Snap physical cards with device camera
                      </div>
                    </div>
                    <i className="fa-solid fa-chevron-right" style={{ color: '#94a3b8', fontSize: '12px' }} />
                  </button>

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
                    <div style={{ width: '44px', height: '44px', borderRadius: '12px', background: 'rgba(124, 58, 237, 0.12)', color: '#7c3aed', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: '1.2rem', flexShrink: 0 }}>
                      <i className="fa-solid fa-images"></i>
                    </div>
                    <div style={{ flex: 1 }}>
                      <div style={{ fontSize: '15px', fontWeight: 700, color: 'var(--text-primary, #111827)' }}>
                        Upload from Files
                      </div>
                      <div style={{ fontSize: '12px', color: 'var(--text-secondary, #6b7280)' }}>
                        Upload 1 or batch up to 100+ images
                      </div>
                    </div>
                    <i className="fa-solid fa-chevron-right" style={{ color: '#94a3b8', fontSize: '12px' }} />
                  </button>
                </div>
              )}
            </motion.div>
          </>
        )}
      </AnimatePresence>

      {/* Synchronous hidden inputs for direct trusted user gestures (iOS/Android compatible) */}
      <input
        type="file"
        accept="image/*,image/heic,image/heif"
        capture="environment"
        ref={singleCameraInputRef}
        onChange={handleSingleCameraSelected}
        style={{ position: 'fixed', top: '-1000px', left: '-1000px', opacity: 0, pointerEvents: 'none' }}
      />
      <input
        type="file"
        accept="image/*,image/heic,image/heif"
        capture="environment"
        ref={doubleCameraInputRef}
        onChange={handleDoubleCameraSelected}
        style={{ position: 'fixed', top: '-1000px', left: '-1000px', opacity: 0, pointerEvents: 'none' }}
      />
      <input
        type="file"
        accept="image/*,image/heic,image/heif"
        multiple
        ref={galleryInputRef}
        onChange={handleGallerySelected}
        style={{ position: 'fixed', top: '-1000px', left: '-1000px', opacity: 0, pointerEvents: 'none' }}
      />

      <div className="fab-container">
        <button
          type="button"
          className={`fab-button ${scanMenuOpen ? 'fab-open' : ''}`}
          onClick={() => {
            if (scanMenuOpen) {
              setScanMenuOpen(false);
              setSelectedSideType(null);
            } else {
              setScanMenuOpen(true);
            }
          }}
          aria-label="New scan"
        >
          <i className={scanMenuOpen ? "fa-solid fa-xmark" : "fa-solid fa-qrcode"}></i>
        </button>
      </div>

      {/* Bottom Tab Bar */}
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
  );
}