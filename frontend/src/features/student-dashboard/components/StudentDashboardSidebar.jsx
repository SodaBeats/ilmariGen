import { useContext, useState } from "react";
import { NavLink } from "react-router-dom";
import toast from "react-hot-toast";
import { AuthContext } from "../../../app/providers/AuthProvider";
import { ConfirmDialog } from "../../../components/ui/ConfirmDialog";
import { ThemeToggle } from "../../../components/layout/ThemeToggle";
import { getInitials } from "../../../util/getInitials";
import ccdiLogo from "../../../assets/ccdi-logo.webp";

// Student dashboard nav — AdminSidebar's markup copied (features stay
// self-contained: no cross-feature imports) with the single student section
// and the signed-in user's block above the same ThemeToggle + confirm-logout
// pair admin uses. `end` on /student keeps the link exact. The login payload
// carries first_name (last_name only when present), so the name falls back
// through whatever fields exist.
const NAV_ITEMS = [{ to: "/student", label: "Dashboard", end: true }];

function getDisplayName(userInfo) {
  const firstName = userInfo?.first_name || userInfo?.firstName || "";
  const lastName = userInfo?.last_name || userInfo?.lastName || "";
  return [firstName, lastName].filter(Boolean).join(" ") || "Student";
}

export function StudentDashboardSidebar() {
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const { logout, userInfo } = useContext(AuthContext);

  const displayName = getDisplayName(userInfo);
  const initials = getInitials(displayName);

  const confirmLogout = async () => {
    setShowLogoutConfirm(false);
    try {
      await logout();
    } catch (error) {
      toast.error(error.message || "Something went wrong while logging out");
    }
  };

  return (
    <nav
      aria-label="Sections"
      className="shrink-0 flex flex-col bg-sidebar border-b-2 border-accent/50 lg:border-b-0 lg:border-r-2 lg:w-56 lg:h-full font-body"
    >
      {/* Brand header (logo + app name, TeacherTopbar pattern), linked to
          the dashboard home. */}
      <div className="border-b border-white/20 px-4 py-3">
        <NavLink to="/student" className="group flex items-center gap-2.5">
          <img
            src={ccdiLogo}
            alt="CCDI"
            className="h-9 w-9 rounded-md object-contain"
          />
          <span className="font-display text-base font-bold text-white transition-colors group-hover:text-white/80">
            IlmariGen
          </span>
        </NavLink>
      </div>

      {/* Horizontal strip on mobile, vertical rail from lg up. */}
      <ul className="flex lg:flex-col gap-1 p-2 overflow-x-auto">
        {NAV_ITEMS.map(({ to, label, end }) => (
          <li key={to}>
            <NavLink
              to={to}
              end={end}
              className={({ isActive }) =>
                `block rounded-md px-3 py-2 text-sm whitespace-nowrap transition-colors ${
                  isActive
                    ? "bg-accent text-white font-medium"
                    : "text-white hover:bg-white/10"
                }`
              }
            >
              {label}
            </NavLink>
          </li>
        ))}
      </ul>

      <div className="mt-auto border-t border-white/20 p-2 lg:border-t-0">
        <div className="flex items-center gap-2 px-3 py-2">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-display font-bold text-white">
            {initials}
          </span>
          <span className="min-w-0 truncate text-sm text-white">
            {displayName}
          </span>
        </div>
        <button
          type="button"
          className="w-full rounded-md px-3 py-2 text-left text-sm text-white transition-colors hover:bg-white/10"
          onClick={() => setShowLogoutConfirm(true)}
        >
          Log out
        </button>
      </div>

      <ConfirmDialog
        open={showLogoutConfirm}
        title="Log out?"
        message="Are you sure you want to log out?"
        confirmLabel="Log out"
        onConfirm={confirmLogout}
        onCancel={() => setShowLogoutConfirm(false)}
      />
    </nav>
  );
}
