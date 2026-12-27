import { useState, type FormEvent } from "react";
import { Link, Navigate, useNavigate } from "react-router-dom";
import { Mail, LockKeyhole, UserRound, ArrowRight } from "lucide-react";
import { api, ApiError } from "../lib/api";
import { useAuth } from "../context/AuthContext";

function AuthShell({
  title,
  subtitle,
  children
}: {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}) {
  return (
    <div className="mx-auto flex min-h-[calc(100vh-4rem)] max-w-md items-center px-4 py-8 sm:py-12">
      <section className="panel w-full rounded-3xl p-5 sm:p-8">
        <div className="mb-6">
          <p className="mb-2 text-xs font-black uppercase tracking-[0.22em] text-emerald-400">
            Krikbuzz Live
          </p>
          <h1 className="text-3xl font-black">{title}</h1>
          <p className="mt-2 text-sm text-slate-400">{subtitle}</p>
        </div>
        {children}
      </section>
    </div>
  );
}

export function LoginPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (user) return <Navigate to="/profile" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const response = await api.login(email, password);
      login(response.token, response.user);
      navigate("/profile");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to sign in right now."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Welcome back"
      subtitle="Sign in to predict overs and join the fan chat."
    >
      <form className="space-y-4" onSubmit={submit}>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-300">
            Email
          </span>
          <div className="auth-field">
            <Mail size={18} className="auth-field-icon" aria-hidden="true" />
            <input
              className="auth-input"
              type="email"
              name="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              spellCheck={false}
              required
            />
          </div>
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-300">
            Password
          </span>
          <div className="auth-field">
            <LockKeyhole
              size={18}
              className="auth-field-icon"
              aria-hidden="true"
            />
            <input
              className="auth-input"
              type="password"
              name="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="Enter your password"
              autoComplete="current-password"
              required
            />
          </div>
        </label>
        {error && (
          <p
            className="rounded-xl bg-red-400/10 px-3 py-2 text-sm text-red-300"
            role="alert"
          >
            {error}
          </p>
        )}
        <button
          disabled={loading}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 font-black text-navy-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
          type="submit"
        >
          {loading ? "Signing in..." : "Log in"} <ArrowRight size={18} />
        </button>
      </form>
      <p className="mt-5 text-center text-sm text-slate-400">
        New here?{" "}
        <Link className="font-bold text-emerald-400" to="/signup">
          Create an account
        </Link>
      </p>
    </AuthShell>
  );
}

export function SignupPage() {
  const { user, login } = useAuth();
  const navigate = useNavigate();
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  if (user) return <Navigate to="/profile" replace />;

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setError("");
    setLoading(true);
    try {
      const response = await api.signup(name, email, password);
      login(response.token, response.user);
      navigate("/profile");
    } catch (caught) {
      setError(
        caught instanceof ApiError
          ? caught.message
          : "Unable to create your account."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell
      title="Join the crowd"
      subtitle="Create a fan account to predict overs and chat live."
    >
      <form className="space-y-4" onSubmit={submit}>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-300">
            Display name
          </span>
          <div className="auth-field">
            <UserRound
              size={18}
              className="auth-field-icon"
              aria-hidden="true"
            />
            <input
              className="auth-input"
              name="name"
              value={name}
              onChange={(event) => setName(event.target.value)}
              placeholder="Your name"
              autoComplete="name"
              required
            />
          </div>
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-300">
            Email
          </span>
          <div className="auth-field">
            <Mail size={18} className="auth-field-icon" aria-hidden="true" />
            <input
              className="auth-input"
              type="email"
              name="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              placeholder="you@example.com"
              autoComplete="email"
              spellCheck={false}
              required
            />
          </div>
        </label>
        <label className="block">
          <span className="mb-2 block text-sm font-semibold text-slate-300">
            Password
          </span>
          <div className="auth-field">
            <LockKeyhole
              size={18}
              className="auth-field-icon"
              aria-hidden="true"
            />
            <input
              className="auth-input"
              type="password"
              name="password"
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              placeholder="At least 8 characters"
              autoComplete="new-password"
              minLength={8}
              required
            />
          </div>
          <span className="mt-1 block text-xs text-slate-500">
            At least 8 characters with one letter and number.
          </span>
        </label>
        {error && (
          <p
            className="rounded-xl bg-red-400/10 px-3 py-2 text-sm text-red-300"
            role="alert"
          >
            {error}
          </p>
        )}
        <button
          disabled={loading}
          className="flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-emerald-400 font-black text-navy-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-60"
          type="submit"
        >
          {loading ? "Creating account..." : "Create account"}{" "}
          <ArrowRight size={18} />
        </button>
      </form>
      <p className="mt-5 text-center text-sm text-slate-400">
        Already have an account?{" "}
        <Link className="font-bold text-emerald-400" to="/login">
          Log in
        </Link>
      </p>
    </AuthShell>
  );
}
