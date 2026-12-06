import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "./icons";

type AppKey = "mail" | "calendar" | "admin";

const APPS: { key: AppKey; label: string; icon: IconName; path: string }[] = [
  { key: "mail", label: "Mail", icon: "mail", path: "/" },
  { key: "calendar", label: "Calendar", icon: "calendar", path: "/calendar" },
  { key: "admin", label: "Admin", icon: "shield", path: "/admin" },
];

/**
 * The 9-dot launcher. Admin only appears when the signed-in account can open
 * the admin console.
 */
export function AppLauncher({
  current,
  isAdmin,
  onNavigate,
}: {
  current: AppKey;
  isAdmin: boolean;
  onNavigate: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const apps = APPS.filter((app) => app.key !== "admin" || isAdmin);

  return (
    <div className="launcher-wrap" ref={wrapRef}>
      <button
        className={`launcher-btn ${open ? "open" : ""}`}
        onClick={() => setOpen((value) => !value)}
        aria-label="Apps"
        aria-haspopup="menu"
        aria-expanded={open}
        title="Apps"
      >
        <Icon name="apps" size={19} />
      </button>
      {open ? (
        <div className="app-menu" role="menu">
          <div className="app-menu-title">Apps</div>
          <div className="app-menu-grid">
            {apps.map((app) => (
              <button
                key={app.key}
                role="menuitem"
                className={`app-tile ${current === app.key ? "current" : ""}`}
                onClick={() => {
                  setOpen(false);
                  onNavigate(app.path);
                }}
              >
                <span className="app-tile-icon">
                  <Icon name={app.icon} size={21} />
                </span>
                <span>{app.label}</span>
              </button>
            ))}
          </div>
          <div className="app-menu-foot">
            {isAdmin ? "You can open every app." : "Ask an admin if you need more access."}
          </div>
        </div>
      ) : null}
    </div>
  );
}
