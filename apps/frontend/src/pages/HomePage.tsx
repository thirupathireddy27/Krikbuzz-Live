import { Link } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";
import { api } from "../lib/api";
import { LoadingState, ErrorState, EmptyState } from "../components/StateViews";

export function HomePage() {
  const matches = useQuery({
    queryKey: ["matches"],
    queryFn: api.matches,
    refetchInterval: 15_000
  });

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-6 lg:px-8">
      <section className="mb-6 flex items-end justify-between">
        <div>
          <p className="mb-1 text-xs font-black uppercase tracking-[0.24em] text-emerald-400">
            Today
          </p>
          <h1 className="text-2xl font-black tracking-tight sm:text-3xl">
            Live matches
          </h1>
        </div>
        <div className="hidden items-center gap-2 rounded-full border border-emerald-400/20 bg-emerald-400/10 px-3 py-1.5 text-xs font-bold text-emerald-300 sm:flex">
          <span className="live-pulse h-2 w-2 rounded-full bg-emerald-400" />
          LIVE COVERAGE
        </div>
      </section>

      {matches.isLoading && <LoadingState label="Loading live matches..." />}
      {matches.isError && (
        <ErrorState
          message={
            matches.error instanceof Error
              ? matches.error.message
              : "Live match data is unavailable."
          }
          onRetry={() => void matches.refetch()}
        />
      )}
      {matches.data?.length === 0 && (
        <EmptyState
          title="No matches available"
          message="The next match will appear here automatically."
        />
      )}

      <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
        {matches.data?.map((match) => (
          <Link
            key={match.id}
            to={`/matches/${match.id}`}
            className="panel group rounded-2xl p-5 transition duration-300 hover:-translate-y-1 hover:border-emerald-400/25 hover:shadow-glow"
          >
            <div className="mb-5 flex items-start justify-between">
              <div>
                <div className="mb-2 flex items-center gap-2">
                  {match.status === "LIVE" ? (
                    <span className="flex items-center gap-1.5 rounded-full bg-emerald-400/10 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-emerald-300">
                      <span className="live-pulse h-1.5 w-1.5 rounded-full bg-emerald-400" />
                      Live
                    </span>
                  ) : (
                    <span className="rounded-full bg-white/5 px-2 py-1 text-[10px] font-black uppercase tracking-wider text-slate-400">
                      {match.status}
                    </span>
                  )}
                </div>
                <h2 className="text-lg font-black">{match.title}</h2>
              </div>
              <ArrowRight
                className="text-slate-600 transition group-hover:translate-x-1 group-hover:text-emerald-400"
                size={20}
              />
            </div>

            {match.currentScore ? (
              <div className="grid grid-cols-2 items-end">
                <div>
                  <p className="text-xs font-bold text-slate-500">
                    INNINGS {match.currentScore.inningsNumber}
                  </p>
                  <p className="mt-1 text-4xl font-black tracking-tight">
                    {match.currentScore.totalRuns}
                    <span className="text-slate-500">
                      /{match.currentScore.wickets}
                    </span>
                  </p>
                </div>
                <div className="text-right">
                  <p className="text-sm font-black text-emerald-400">
                    {match.currentScore.overs} ov
                  </p>
                  <p className="mt-1 text-xs text-slate-400">
                    RR {match.currentScore.runRate.toFixed(2)}
                  </p>
                </div>
              </div>
            ) : (
              <p className="text-sm text-slate-500">Score data unavailable</p>
            )}
          </Link>
        ))}
      </div>
    </div>
  );
}
