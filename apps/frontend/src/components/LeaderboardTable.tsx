import { Trophy } from "lucide-react";
import type { LeaderboardEntry } from "../types";

export function LeaderboardTable({
  entries,
  compact = false
}: {
  entries: LeaderboardEntry[];
  compact?: boolean;
}) {
  if (entries.length === 0) {
    return (
      <p className="py-10 text-center text-sm text-slate-500">
        No predictions scored yet
      </p>
    );
  }

  return (
    <div className="overflow-hidden">
      <div className="grid grid-cols-[44px_minmax(0,1fr)_70px] items-center px-2 pb-2 text-[10px] font-black uppercase tracking-wider text-slate-500 sm:grid-cols-[44px_minmax(0,1fr)_90px_90px_70px]">
        <span>Rank</span>
        <span>User</span>
        <span className="text-right">Pts</span>
        {!compact && <span className="text-right">Correct</span>}
        {!compact && <span className="text-right">Total</span>}
      </div>
      <div className="space-y-1">
        {entries.map((entry) => (
          <div
            key={`${entry.rank}-${entry.name}`}
            className="grid grid-cols-[44px_minmax(0,1fr)_70px] items-center rounded-xl px-2 py-3 text-sm sm:grid-cols-[44px_minmax(0,1fr)_90px_90px_70px]"
          >
            <span
              className={`flex h-7 w-7 items-center justify-center rounded-lg text-xs font-black ${entry.rank <= 3 ? "bg-emerald-400 text-navy-950" : "bg-white/5 text-slate-400"}`}
            >
              {entry.rank <= 3 ? <Trophy size={13} /> : entry.rank}
            </span>
            <span className="truncate font-bold">{entry.name}</span>
            <span className="text-right font-black text-emerald-400">
              {entry.totalPoints}
            </span>
            {!compact && (
              <span className="text-right text-slate-400">
                {entry.correctPredictions}
              </span>
            )}
            {!compact && (
              <span className="text-right text-slate-400">
                {entry.totalPredictions}
              </span>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
