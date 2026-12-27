import { Link, NavLink, Outlet, useLocation } from "react-router-dom";
import {
  CircleUserRound,
  LayoutDashboard,
  LogOut,
  Radio,
  Shield,
  Trophy
} from "lucide-react";
import { useAuth } from "../context/AuthContext";

const navClass = ({ isActive }: { isActive: boolean }) =>
  `flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-semibold transition ${
    isActive
      ? "bg-white/10 text-white"
      : "text-slate-400 hover:bg-white/5 hover:text-white"
  }`;

export function Layout() {
  const { user, logout } = useAuth();
  const location = useLocation();

  return (
    <div className="min-h-screen pb-20 md:pb-0">
      <header className="sticky top-0 z-40 border-b border-white/5 bg-navy-950/90 backdrop-blur-xl">
        <div className="mx-auto flex h-16 max-w-[1440px] items-center justify-between px-4 lg:px-8">
          <Link
            to="/"
            className="flex items-center gap-2 rounded-lg"
            aria-label="Krikbuzz Live home"
          >
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-300 to-emerald-600 text-navy-950 shadow-glow">
              <Radio size={18} strokeWidth={2.5} />
            </span>
            <span className="text-lg font-black tracking-tight">
              Krikbuzz <span className="text-emerald-400">Live</span>
            </span>
          </Link>

          <nav
            className="hidden items-center gap-1 md:flex"
            aria-label="Primary navigation"
          >
            <NavLink to="/" className={navClass}>
              <LayoutDashboard size={17} /> Live
            </NavLink>
            <NavLink to="/leaderboard" className={navClass}>
              <Trophy size={17} /> Leaderboard
            </NavLink>
            {user?.role === "ADMIN" && (
              <NavLink to="/admin" className={navClass}>
                <Shield size={17} /> Admin
              </NavLink>
            )}
          </nav>

          {user ? (
            <div className="flex items-center gap-2">
              <Link
                to="/profile"
                className="flex h-9 items-center gap-2 rounded-xl border border-white/10 bg-white/5 px-3 text-sm text-slate-200"
              >
                <CircleUserRound size={18} />
                <span className="hidden sm:inline">{user.name}</span>
              </Link>
              <button
                type="button"
                onClick={logout}
                className="hidden h-9 items-center gap-2 rounded-xl px-3 text-sm text-slate-400 hover:bg-white/5 hover:text-white md:flex"
                aria-label="Log out"
              >
                <LogOut size={17} />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-2">
              <Link
                to="/login"
                className="rounded-xl px-3 py-2 text-sm font-semibold text-slate-300 hover:text-white"
              >
                Log in
              </Link>
              <Link
                to="/signup"
                className="rounded-xl bg-emerald-400 px-3 py-2 text-sm font-black text-navy-950 hover:bg-emerald-300"
              >
                Join
              </Link>
            </div>
          )}
        </div>
      </header>

      <main>
        <Outlet />
      </main>

      <nav
        className="fixed bottom-0 left-0 right-0 z-50 grid grid-cols-4 border-t border-white/10 bg-navy-950/95 px-2 py-2 backdrop-blur-xl md:hidden"
        aria-label="Mobile navigation"
      >
        <NavLink
          to="/"
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 rounded-lg py-2 text-xs ${isActive ? "text-emerald-400" : "text-slate-500"}`
          }
        >
          <LayoutDashboard size={19} />
          <span>Live</span>
        </NavLink>
        <NavLink
          to="/leaderboard"
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 rounded-lg py-2 text-xs ${isActive ? "text-emerald-400" : "text-slate-500"}`
          }
        >
          <Trophy size={19} />
          <span>Leaders</span>
        </NavLink>
        <NavLink
          to={user ? "/profile" : "/login"}
          className={({ isActive }) =>
            `flex flex-col items-center gap-1 rounded-lg py-2 text-xs ${isActive ? "text-emerald-400" : "text-slate-500"}`
          }
        >
          <CircleUserRound size={19} />
          <span>{user ? "Profile" : "Login"}</span>
        </NavLink>
        {user?.role === "ADMIN" ? (
          <NavLink
            to="/admin"
            className={({ isActive }) =>
              `flex flex-col items-center gap-1 rounded-lg py-2 text-xs ${isActive ? "text-emerald-400" : "text-slate-500"}`
            }
          >
            <Shield size={19} />
            <span>Admin</span>
          </NavLink>
        ) : (
          <span
            className="flex flex-col items-center gap-1 rounded-lg py-2 text-xs text-slate-600"
            aria-hidden="true"
          >
            <Radio size={19} />
            <span>Live</span>
          </span>
        )}
      </nav>

      {location.pathname === "/" && (
        <span className="sr-only">Live matches page</span>
      )}
    </div>
  );
}
