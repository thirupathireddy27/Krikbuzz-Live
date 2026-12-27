import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { LeaderboardTable } from "../components/LeaderboardTable";
import { LoadingState, ErrorState, EmptyState } from "../components/StateViews";

export function LeaderboardPage() {
  const matches = useQuery({
    queryKey: ["matches"],
    queryFn: api.matches
  });
  const matchId =
    matches.data?.find((match) => match.status === "LIVE")?.id ??
    matches.data?.[0]?.id;
  const leaderboard = useQuery({
    queryKey: ["leaderboard", matchId],
    queryFn: () => api.leaderboard(matchId ?? ""),
    enabled: Boolean(matchId),
    refetchInterval: 15_000
  });

  if (matches.isLoading || leaderboard.isLoading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <LoadingState label="Loading leaderboard..." />
      </div>
    );
  }
  if (matches.isError || leaderboard.isError) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <ErrorState
          message="Leaderboard data is unavailable."
          onRetry={() => {
            void matches.refetch();
            void leaderboard.refetch();
          }}
        />
      </div>
    );
  }
  if (!matchId) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-8">
        <EmptyState
          title="No match selected"
          message="The leaderboard will appear when a match is available."
        />
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <div className="mb-6">
        <p className="text-xs font-black uppercase tracking-[0.22em] text-emerald-400">
          Match rankings
        </p>
        <h1 className="mt-1 text-3xl font-black">Leaderboard</h1>
      </div>
      <section className="panel rounded-3xl p-5 sm:p-6">
        <LeaderboardTable entries={leaderboard.data?.leaderboard ?? []} />
      </section>
    </div>
  );
}
