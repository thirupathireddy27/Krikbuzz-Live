import { useQuery } from "@tanstack/react-query";
import { Sparkles, Trophy, Gauge, Clock3 } from "lucide-react";
import { api } from "../lib/api";
import { LoadingState, ErrorState } from "./StateViews";

export function InningsSummary({
  matchId,
  inningsNumber
}: {
  matchId: string;
  inningsNumber: number;
}) {
  const summary = useQuery({
    queryKey: ["innings-summary", matchId, inningsNumber],
    queryFn: () => api.inningsSummary(matchId, inningsNumber),
    retry: false,
    refetchInterval: (query) =>
      query.state.data?.status === "COMPLETED" ||
      query.state.data?.status === "FAILED"
        ? false
        : 3_000
  });

  if (summary.isLoading) {
    return (
      <section className="panel rounded-3xl p-5" aria-label="Innings summary">
        <LoadingState label="Loading innings summary..." />
      </section>
    );
  }

  if (summary.isError) {
    const status =
      typeof summary.error === "object" &&
      summary.error !== null &&
      "status" in summary.error
        ? Number(summary.error.status)
        : 0;
    if (status === 404) {
      return null;
    }
    return (
      <ErrorState
        title="Innings summary unavailable"
        message={
          summary.error instanceof Error
            ? summary.error.message
            : "The summary could not be loaded."
        }
        onRetry={() => void summary.refetch()}
      />
    );
  }

  if (!summary.data || summary.data.status === "PENDING") {
    return (
      <section className="panel rounded-3xl p-5" aria-label="Innings summary">
        <div className="flex items-center gap-2 text-violet-300">
          <Sparkles size={17} />
          <h2 className="font-black text-slate-100">AI innings summary</h2>
        </div>
        <p className="mt-3 text-sm text-slate-400">
          Preparing the verified innings summary...
        </p>
      </section>
    );
  }

  if (summary.data.status === "FAILED") {
    return (
      <section className="panel rounded-3xl p-5" aria-label="Innings summary">
        <h2 className="font-black">AI innings summary</h2>
        <p className="mt-3 text-sm text-slate-400">
          The innings summary could not be generated. Verified statistics remain
          available below.
        </p>
      </section>
    );
  }

  const data = summary.data;
  return (
    <section className="panel rounded-3xl p-5" aria-label="AI innings summary">
      <div className="flex items-center gap-2">
        <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-violet-400/15 text-violet-300">
          <Sparkles size={18} />
        </span>
        <div>
          <p className="text-xs font-black uppercase tracking-wider text-violet-300">
            Verified AI summary
          </p>
          <h2 className="font-black">Innings {data.inningsNumber}</h2>
        </div>
      </div>

      {data.summary && (
        <p className="mt-4 text-sm leading-6 text-slate-200">{data.summary}</p>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="rounded-2xl border border-white/5 bg-navy-950/35 p-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Trophy size={13} /> Top batter
          </div>
          {data.topBatter ? (
            <p className="mt-2 text-sm font-black">
              {data.topBatter.name} · {data.topBatter.runs} runs
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-500">Unavailable</p>
          )}
        </div>
        <div className="rounded-2xl border border-white/5 bg-navy-950/35 p-3">
          <div className="flex items-center gap-1.5 text-xs text-slate-500">
            <Gauge size={13} /> Top bowler
          </div>
          {data.topBowler ? (
            <p className="mt-2 text-sm font-black">
              {data.topBowler.name} · {data.topBowler.wickets ?? 0} wkts
            </p>
          ) : (
            <p className="mt-2 text-sm text-slate-500">Unavailable</p>
          )}
        </div>
      </div>

      {data.moments.length > 0 && (
        <div className="mt-4 space-y-2" aria-label="Important innings moments">
          {data.moments.slice(0, 3).map((moment, index) => (
            <article
              key={`${moment.kind}-${moment.seq ?? index}`}
              className="rounded-2xl border border-white/5 bg-navy-950/35 p-3"
            >
              <p className="text-xs font-black text-emerald-400">
                {index + 1}. {moment.title}
              </p>
              <p className="mt-1 text-sm leading-5 text-slate-300">
                {moment.detail}
              </p>
            </article>
          ))}
        </div>
      )}

      <div className="mt-4 flex items-center gap-2 text-xs text-slate-500">
        <Clock3 size={13} />
        {data.verifiedFacts.totalRuns}/{data.verifiedFacts.wickets} in{" "}
        {data.verifiedFacts.overs} overs · RR{" "}
        {data.verifiedFacts.runRate.toFixed(2)}
      </div>
    </section>
  );
}
