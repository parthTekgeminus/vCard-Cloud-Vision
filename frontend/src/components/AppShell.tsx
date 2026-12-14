import {
  createContext,
  useContext,
  useEffect,
  useState,
  type ReactNode,
} from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { AnimatePresence, MotionConfig, motion } from "framer-motion";
import {
  ScanLine,
  LayoutDashboard,
  ContactRound,
  Star,
  UserRound,
  Camera,
  Images,
  X,
  IdCard,
  ChevronRight,
} from "lucide-react";
import { Button } from "@/components/ui/button";

export function Brand() {
  return (
    <div className="brand">
      <span className="brand-mark">
        <IdCard />
      </span>
      <span>BizScan</span>
    </div>
  );
}

export function Partners() {
  const base = import.meta.env.BASE_URL || "/";
  return (
    <div className="partners">
      <img src={`${base}Tekgeminus Logo.svg`} alt="TEKGEMINUS" />
      <span className="partner-divider" />
      <img src={`${base}LMIA-logo.png`} alt="LMIA" />
    </div>
  );
}

const ScanMenuContext = createContext<() => void>(() => {});

/** Opens the "Scan Business Cards" chooser from anywhere inside the shell. */
export const useScanMenu = () => useContext(ScanMenuContext);

const links = [
  { to: "/", label: "Dashboard", Icon: LayoutDashboard },
  { to: "/cards", label: "My Cards", Icon: ContactRound },
  { to: "/starred", label: "Starred", Icon: Star },
  { to: "/account", label: "Account", Icon: UserRound },
] as const;

export function AppShell({ children }: { children: ReactNode }) {
  const [menu, setMenu] = useState(false);
  const { pathname } = useLocation();
  const navigate = useNavigate();

  const startScan = () => {
    if ("vibrate" in navigator) navigator.vibrate(10);
    // The bottom nav (and its FAB) is shown below 1024px
    if (window.matchMedia("(max-width: 1023px)").matches) {
      navigate("/scan?mode=camera", { state: { mode: "camera" } });
    } else {
      setMenu(true);
    }
  };

  const isActive = (to: string) =>
    to === "/cards"
      ? pathname === "/cards" || pathname.startsWith("/contacts")
      : to === "/account"
        ? pathname === "/account" || pathname === "/settings"
        : pathname === to;

  useEffect(() => {
    setMenu(false);
  }, [pathname]);

  useEffect(() => {
    const handleOpen = () => startScan();
    window.addEventListener("bizscan:open-scan-menu", handleOpen);
    return () =>
      window.removeEventListener("bizscan:open-scan-menu", handleOpen);
  }, []);

  useEffect(() => {
    if (!menu) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu]);

  const renderNavLink = (index: number, className: string) => {
    const l = links[index];
    if (!l) return null;
    const active = isActive(l.to);
    return (
      <Link
        to={l.to}
        className={`${className} ${active ? "active" : ""}`}
        aria-current={active ? "page" : undefined}
      >
        <l.Icon />
        <span>{l.label}</span>
      </Link>
    );
  };

  return (
    <MotionConfig reducedMotion="user">
      <ScanMenuContext.Provider value={startScan}>
        <div className="app-shell">
          <aside className="side-nav">
            <Link to="/" aria-label="BizScan dashboard" className="side-brand">
              <Brand />
            </Link>
            <button type="button" className="side-scan" onClick={startScan}>
              <ScanLine />
              New scan
            </button>
            <nav className="side-links" aria-label="Main navigation">
              {links.map((l, i) => (
                <span key={l.to}>{renderNavLink(i, "side-link")}</span>
              ))}
            </nav>
            <div className="side-foot">
              <span className="side-foot-label">In partnership with</span>
              <Partners />
            </div>
          </aside>

          <div className="app-main">
            <header className="app-header">
              <Link to="/" aria-label="BizScan dashboard">
                <Brand />
              </Link>
              <Partners />
            </header>
            {children}
          </div>
        </div>

        <nav className="bottom-nav" aria-label="Main navigation">
          <div className="nav-inner">
            {renderNavLink(0, "nav-link")}
            {renderNavLink(1, "nav-link")}
            <Button
              type="button"
              className="scan-fab"
              size="icon"
              onClick={startScan}
              aria-label="New scan"
              title="New scan"
            >
              <ScanLine />
            </Button>
            {renderNavLink(2, "nav-link")}
            {renderNavLink(3, "nav-link")}
          </div>
        </nav>

        <AnimatePresence>
          {menu && (
            <motion.div
              className="dialog-overlay"
              onClick={() => setMenu(false)}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.18 }}
            >
              <motion.div
                role="dialog"
                aria-modal="true"
                aria-labelledby="scan-chooser-title"
                className="dialog"
                onClick={(e) => e.stopPropagation()}
                initial={{ opacity: 0, y: 24, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 16, scale: 0.98 }}
                transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
              >
                <div className="dialog-title">
                  <h2 id="scan-chooser-title">Scan Business Cards</h2>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    onClick={() => setMenu(false)}
                    aria-label="Close"
                  >
                    <X />
                  </Button>
                </div>
                <p className="muted">
                  1 photo (Single-sided) or 2 photos (Double-sided)
                </p>
                <Link
                  to="/scan?mode=camera"
                  state={{ mode: "camera" }}
                  onClick={() => setMenu(false)}
                  className="scan-choice"
                >
                  <span className="icon-tile tone-primary">
                    <Camera />
                  </span>
                  <span className="scan-choice-text">
                    <strong>Camera</strong>
                    <small>Take a photo of the card now</small>
                  </span>
                  <ChevronRight />
                </Link>
                <Link
                  to="/scan?mode=upload"
                  state={{ mode: "upload" }}
                  onClick={() => setMenu(false)}
                  className="scan-choice"
                >
                  <span className="icon-tile tone-crimson">
                    <Images />
                  </span>
                  <span className="scan-choice-text">
                    <strong>Upload</strong>
                    <small>Choose photos you already have</small>
                  </span>
                  <ChevronRight />
                </Link>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </ScanMenuContext.Provider>
    </MotionConfig>
  );
}
