import { Navigate, Link } from "react-router-dom";
import { CircleUserRound, ShieldCheck, LogOut } from "lucide-react";
import { useAuth } from "../context/AuthContext";

export function ProfilePage() {
  const { user, logout } = useAuth();
  if (!user) return <Navigate to="/login" replace />;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <section className="panel rounded-3xl p-6">
        <div className="flex flex-col items-start gap-5 sm:flex-row sm:items-center">
          <span className="flex h-20 w-20 items-center justify-center rounded-3xl bg-emerald-400 text-navy-950">
            <CircleUserRound size={42} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-400">
              Fan profile
            </p>
            <h1 className="mt-1 truncate text-3xl font-black">{user.name}</h1>
            <p className="mt-1 text-sm text-slate-400">{user.email}</p>
            <span className="mt-3 inline-flex items-center gap-1.5 rounded-full bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-300">
              <ShieldCheck size={14} />
              {user.role}
            </span>
          </div>
        </div>

        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          <Link
            to="/"
            className="rounded-2xl border border-white/10 bg-navy-950/35 p-5 hover:border-emerald-400/20"
          >
            <p className="text-xs text-slate-500">Explore</p>
            <p className="mt-1 font-black">Live match centre</p>
          </Link>
          <Link
            to="/leaderboard"
            className="rounded-2xl border border-white/10 bg-navy-950/35 p-5 hover:border-emerald-400/20"
          >
            <p className="text-xs text-slate-500">Rankings</p>
            <p className="mt-1 font-black">View leaderboard</p>
          </Link>
        </div>

        <button
          type="button"
          onClick={logout}
          className="mt-6 flex h-11 items-center gap-2 rounded-xl border border-white/10 px-4 text-sm font-bold text-slate-300 hover:bg-white/5"
        >
          <LogOut size={17} />
          Log out
        </button>
      </section>
    </div>
  );
}
