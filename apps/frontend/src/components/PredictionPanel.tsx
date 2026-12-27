import { useEffect, useMemo, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Clock3, LockKeyhole, Sparkles } from "lucide-react";
import { ApiError, api } from "../lib/api";
import { useAuth } from "../context/AuthContext";
import type { MatchDetail } from "../types";

const buckets = ["0-5", "6-10", "11+"] as const;

export function PredictionPanel({ match }: { match: MatchDetail }) {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [selected, setSelected] = useState<(typeof buckets)[number] | null>(
    null
  );
  const [message, setMessage] = useState("");
  const [remaining, setRemaining] = useState(0);

  const innings = match.currentScore;
  const nextOver = useMemo(() => {
    if (!innings) return null;
    return Math.floor(innings.legalBalls / 6) + 1;
  }, [innings]);

  useEffect(() => {
    if (!innings) return;
    const update = () => {
      const ballsInOver = innings.legalBalls % 6;
      setRemaining(Math.max(0, (6 - ballsInOver) * 3));
    };
    update();
    const timer = window.setInterval(update, 1000);
    return () => window.clearInterval(timer);
  }, [innings]);

  const mutation = useMutation({
    mutationFn: () =>
      nextOver && selected
        ? api.predict(match.id, match.currentInnings, nextOver, selected)
        : Promise.reject(new Error("Select a bucket first.")),
    onSuccess: () => {
      setMessage("Prediction locked in.");
      void queryClient.invalidateQueries({
        queryKey: ["leaderboard", match.id]
      });
    },
    onError: (error) => {
      setMessage(
        error instanceof ApiError
          ? error.message
          : "Prediction could not be submitted."
      );
    }
  });

  if (!innings) {
    return (
      <section className="panel rounded-3xl p-5">
        <h2 className="font-black">Over prediction</h2>
        <p className="mt-3 text-sm text-slate-500">
          Prediction data unavailable.
        </p>
      </section>
    );
  }

  return (
    <section className="panel rounded-3xl p-5" aria-label="Over prediction">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-xs font-black uppercase tracking-[0.18em] text-emerald-400">
            Next over
          </p>
          <h2 className="mt-1 text-lg font-black">Predict Over {nextOver}</h2>
        </div>
        <div className="flex items-center gap-1.5 rounded-full bg-white/5 px-2.5 py-1.5 text-xs font-bold text-slate-300">
          <Clock3 size={13} />
          {remaining}s
        </div>
      </div>

      <p className="mt-4 text-sm text-slate-400">
        How many total runs will this over produce?
      </p>
      <div
        className="mt-4 grid grid-cols-3 gap-2"
        role="radiogroup"
        aria-label="Run range"
      >
        {buckets.map((bucket) => (
          <button
            type="button"
            role="radio"
            aria-checked={selected === bucket}
            key={bucket}
            onClick={() => setSelected(bucket)}
            className={`h-14 rounded-2xl border text-sm font-black transition ${
              selected === bucket
                ? "border-emerald-400 bg-emerald-400 text-navy-950 shadow-glow"
                : "border-white/10 bg-navy-950/45 text-slate-300 hover:border-white/20"
            }`}
          >
            {bucket}
          </button>
        ))}
      </div>

      {message && (
        <p
          className="mt-3 rounded-xl bg-white/5 px-3 py-2 text-xs text-slate-300"
          role="status"
        >
          {message}
        </p>
      )}

      {user?.role === "FAN" ? (
        <button
          type="button"
          disabled={!selected || mutation.isPending}
          onClick={() => mutation.mutate()}
          className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl bg-white text-sm font-black text-navy-950 transition hover:bg-emerald-300 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Sparkles size={16} />
          {mutation.isPending ? "Locking..." : "Lock prediction"}
        </button>
      ) : (
        <LinkAction />
      )}
    </section>
  );
}

function LinkAction() {
  return (
    <a
      href="/login"
      className="mt-4 flex h-11 items-center justify-center gap-2 rounded-xl border border-white/10 text-sm font-bold text-slate-300 hover:bg-white/5"
    >
      <LockKeyhole size={16} />
      Log in as a fan to predict
    </a>
  );
}
