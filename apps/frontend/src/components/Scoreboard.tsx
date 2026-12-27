import { Activity, Gauge } from "lucide-react";
import type { MatchDetail } from "../types";

export function Scoreboard({
  match,
  cached = false
}: {
  match: MatchDetail;
  cached?: boolean;
}) {
  const innings = match.currentScore;
  const batterBowler = innings?.bowlers.at(-1);

  return (
    <section
      className="panel overflow-hidden rounded-3xl"
      aria-label="Live scoreboard"
    >
      <div className="flex items-center justify-between border-b border-white/5 px-5 py-4">
        <div className="min-w-0">
          <p className="truncate text-sm font-bold text-slate-300">
            {match.title}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">
            Innings {match.currentInnings}
          </p>
        </div>
        {cached ? (
          <span className="rounded-full border border-amber-400/20 bg-amber-400/10 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-amber-200">
            Cached
          </span>
        ) : match.status === "LIVE" ? (
          <span className="flex items-center gap-2 rounded-full bg-emerald-400/10 px-3 py-1.5 text-xs font-black uppercase tracking-wider text-emerald-300">
            <span className="live-pulse h-2 w-2 rounded-full bg-emerald-400" />
            Live
          </span>
        ) : (
          <span className="rounded-full bg-white/5 px-3 py-1.5 text-xs font-black uppercase text-slate-400">
            {match.status}
          </span>
        )}
      </div>

      {innings ? (
        <div className="p-5 sm:p-6">
          <div className="flex items-end justify-between">
            <div>
              <p className="text-xs font-black uppercase tracking-[0.18em] text-slate-500">
                {cached ? "Cached scorecard" : "Current score"}
              </p>
              <p className="mt-2 text-5xl font-black tracking-tighter sm:text-6xl">
                {innings.totalRuns}
                <span className="text-slate-500">/{innings.wickets}</span>
              </p>
            </div>
            <div className="pb-1 text-right">
              <p className="text-lg font-black text-emerald-400">
                {innings.overs}
              </p>
              <p className="text-xs text-slate-500">OVERS</p>
            </div>
          </div>

          <div className="mt-6 grid grid-cols-2 gap-3">
            <div className="rounded-2xl border border-white/5 bg-navy-950/45 p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                <Activity size={15} /> BATTERS
              </div>
              <div className="mt-3 space-y-2 text-sm">
                <div className="flex justify-between gap-2">
                  <span className="truncate text-white">
                    {innings.striker ?? "Not set"}
                  </span>
                  <span className="text-emerald-400">*</span>
                </div>
                <div className="flex justify-between gap-2 text-slate-400">
                  <span className="truncate">
                    {innings.nonStriker ?? "Not set"}
                  </span>
                  <span>-</span>
                </div>
              </div>
            </div>
            <div className="rounded-2xl border border-white/5 bg-navy-950/45 p-4">
              <div className="flex items-center gap-2 text-xs font-bold text-slate-500">
                <Gauge size={15} /> BOWLER
              </div>
              <div className="mt-3">
                <p className="truncate text-sm font-bold">
                  {batterBowler?.bowler ?? "Not set"}
                </p>
                <p className="mt-1 text-xs text-slate-400">
                  {batterBowler
                    ? `${batterBowler.wickets}/${batterBowler.runsConceded} · ${batterBowler.overs}`
                    : "-"}
                </p>
              </div>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-3 gap-2 text-center">
            <div className="rounded-xl bg-white/[0.035] py-3">
              <p className="text-xs text-slate-500">Run rate</p>
              <p className="mt-1 font-black">{innings.runRate.toFixed(2)}</p>
            </div>
            <div className="rounded-xl bg-white/[0.035] py-3">
              <p className="text-xs text-slate-500">Wickets</p>
              <p className="mt-1 font-black">{innings.wickets}</p>
            </div>
            <div className="rounded-xl bg-white/[0.035] py-3">
              <p className="text-xs text-slate-500">Innings</p>
              <p className="mt-1 font-black">{innings.status}</p>
            </div>
          </div>
        </div>
      ) : (
        <div className="p-8 text-center text-sm text-slate-500">
          Score data unavailable
        </div>
      )}
    </section>
  );
}
