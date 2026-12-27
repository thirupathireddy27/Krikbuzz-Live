import { useState } from "react";
import { Navigate } from "react-router-dom";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Play, Shield, Server } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { api, ApiError } from "../lib/api";
import { LoadingState, ErrorState } from "../components/StateViews";

export function AdminPage() {
  const { user } = useAuth();
  const [message, setMessage] = useState("");
  const matches = useQuery({
    queryKey: ["matches"],
    queryFn: api.matches
  });
  const demo = matches.data?.find((match) => match.id === "demo");
  const simulation = useMutation({
    mutationFn: () => api.startSimulation("demo"),
    onSuccess: ({ status }) => setMessage(`Demo simulator status: ${status}`),
    onError: (error) =>
      setMessage(
        error instanceof ApiError
          ? error.message
          : "Unable to control the simulator."
      )
  });

  if (!user) return <Navigate to="/login" replace />;
  if (user.role !== "ADMIN") return <Navigate to="/" replace />;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8">
      <div className="mb-6">
        <p className="text-xs font-black uppercase tracking-[0.22em] text-emerald-400">
          Operations
        </p>
        <h1 className="mt-1 text-3xl font-black">Admin dashboard</h1>
      </div>

      {matches.isLoading ? (
        <LoadingState label="Loading match controls..." />
      ) : matches.isError ? (
        <ErrorState
          message="Unable to load match operations."
          onRetry={() => void matches.refetch()}
        />
      ) : (
        <div className="grid gap-4 md:grid-cols-2">
          <section className="panel rounded-3xl p-6">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-400/10 text-emerald-400">
              <Server size={20} />
            </div>
            <h2 className="mt-4 text-lg font-black">Demo match</h2>
            <p className="mt-1 text-sm text-slate-400">
              {demo
                ? `${demo.title} · ${demo.status}`
                : "Demo match is unavailable"}
            </p>
            <button
              type="button"
              disabled={!demo || simulation.isPending}
              onClick={() => simulation.mutate()}
              className="mt-5 flex h-11 items-center gap-2 rounded-xl bg-emerald-400 px-4 text-sm font-black text-navy-950 disabled:opacity-40"
            >
              <Play size={16} />
              {simulation.isPending ? "Starting..." : "Start simulation"}
            </button>
          </section>
          <section className="panel rounded-3xl p-6">
            <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-violet-400/10 text-violet-300">
              <Shield size={20} />
            </div>
            <h2 className="mt-4 text-lg font-black">Access</h2>
            <p className="mt-1 text-sm text-slate-400">
              Signed in as {user.name} with administrator privileges.
            </p>
            {message && (
              <p
                className="mt-5 rounded-xl bg-white/5 px-3 py-2 text-sm text-slate-300"
                role="status"
              >
                {message}
              </p>
            )}
          </section>
        </div>
      )}
    </div>
  );
}
