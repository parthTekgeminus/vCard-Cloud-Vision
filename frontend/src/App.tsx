import { useState, useRef } from "react";
import { Outlet, NavLink, useLocation, Navigate, useNavigate } from "react-router-dom";
import { useEffect } from "react";
import { useAuth } from "./context/AuthContext";

export default function App() {
  const [fabOpen, setFabOpen] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const location = useLocation();
  const navigate = useNavigate();
  const { user, isAuthenticated, isLoading, logout } = useAuth();
  
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const photosInputRef = useRef<HTMLInputElement>(null);

  const handleFilesSelected = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    if (files.length > 0) {
      navigate('/scan', { state: { files } });
    }
    e.target.value = '';
  };

  // Close menus on route change
  useEffect(() => {
    setFabOpen(false);
    setUserMenuOpen(false);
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

  const userInitial = user?.full_name?.[0]?.toUpperCase() || user?.email?.[0]?.toUpperCase() || 'U';

  // Determine active tab
  const isHome = location.pathname === '/';
  const isContacts = location.pathname.startsWith('/contacts');
  const isScan = location.pathname === '/scan';

  return (
    <div className="app-layout">
      {/* Top Bar */}
      <header className="app-top-bar">
        <div className="nav-logos-container">
          <div className="top-bar-badge">
            <i className="fa-solid fa-bolt"></i>
            vCard
          </div>
          <img src={`${import.meta.env.BASE_URL}tekgeminus-logo.svg`} alt="Tekgeminus" className="nav-logo-image tek-logo" />
          <div className="logo-divider"></div>
          <img src={`${import.meta.env.BASE_URL}lmia-logo.png`} alt="LMIA" className="nav-logo-image lmia-logo" />
        </div>
        <div className="top-bar-right">
          <div
            className="top-bar-avatar"
            onClick={() => setUserMenuOpen(!userMenuOpen)}
          >
            {userInitial}
          </div>
        </div>
      </header>

      {/* User Menu Dropdown */}
      {userMenuOpen && (
        <>
          <div className="user-menu-backdrop" onClick={() => setUserMenuOpen(false)} />
          <div className="user-menu-dropdown">
            <div className="user-menu-header">
              <div className="user-menu-name">{user?.full_name || 'User'}</div>
              <div className="user-menu-email">{user?.email}</div>
            </div>
            <button
              className="user-menu-item danger"
              onClick={() => {
                logout();
                navigate('/login');
              }}
            >
              <i className="fa-solid fa-arrow-right-from-bracket"></i>
              Sign Out
            </button>
          </div>
        </>
      )}

      {/* Main Content */}
      <main className="app-main-content">
        <Outlet />
      </main>

      {/* Action Sheet Backdrop */}
      {fabOpen && (
        <div className="action-sheet-backdrop" onClick={() => setFabOpen(false)} />
      )}

      {/* Action Sheet */}
      {fabOpen && (
        <div className="action-sheet">
          <button
            className="action-sheet-btn camera-btn"
            onClick={() => {
              setFabOpen(false);
              cameraInputRef.current?.click();
            }}
          >
            <i className="fa-solid fa-camera"></i>
            Camera
          </button>
          <button
            className="action-sheet-btn photos-btn"
            onClick={() => {
              setFabOpen(false);
              photosInputRef.current?.click();
            }}
          >
            <i className="fa-solid fa-images"></i>
            Photos
          </button>
        </div>
      )}

      {/* Floating Action Button */}
      <div className="fab-container">
        <button
          className={`fab-button ${fabOpen ? 'fab-open' : ''}`}
          onClick={() => setFabOpen(!fabOpen)}
          aria-label="New scan"
        >
          <i className="fa-solid fa-plus"></i>
        </button>
      </div>

      {/* Bottom Tab Bar */}
      <nav className="bottom-tab-bar">
        <NavLink
          to="/"
          end
          className={`tab-item ${isHome ? 'active' : ''}`}
        >
          <i className="fa-solid fa-house"></i>
          <span className="tab-item-label">Home</span>
        </NavLink>

        <NavLink
          to="/contacts"
          className={`tab-item ${isContacts ? 'active' : ''}`}
        >
          <i className="fa-regular fa-folder"></i>
          <span className="tab-item-label">My Cards</span>
        </NavLink>

        {/* FAB Spacer */}
        <div className="tab-fab-spacer" />

        <NavLink
          to="/scan"
          className={`tab-item ${isScan ? 'active' : ''}`}
        >
          <i className="fa-solid fa-qrcode"></i>
          <span className="tab-item-label">Scan</span>
        </NavLink>

        <NavLink
          to="/settings"
          className={`tab-item ${location.pathname === '/settings' ? 'active' : ''}`}
        >
          <i className="fa-solid fa-gear"></i>
          <span className="tab-item-label">Settings</span>
        </NavLink>
      </nav>

      <input 
        type="file" 
        accept="image/jpeg,image/png,image/webp" 
        capture="environment" 
        style={{ display: 'none' }} 
        ref={cameraInputRef} 
        onChange={handleFilesSelected} 
      />
      <input 
        type="file" 
        accept="image/jpeg,image/png,image/webp" 
        multiple 
        style={{ display: 'none' }} 
        ref={photosInputRef} 
        onChange={handleFilesSelected} 
      />
    </div>
  );
}