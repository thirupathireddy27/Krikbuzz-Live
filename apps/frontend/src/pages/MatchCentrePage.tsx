import { useEffect, useMemo } from "react";
import { useParams } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { api } from "../lib/api";
import { useMatchSocket } from "../hooks/useMatchSocket";
import { Scoreboard } from "../components/Scoreboard";
import { BallFeed } from "../components/BallFeed";
import { PredictionPanel } from "../components/PredictionPanel";
import { ChatPanel } from "../components/ChatPanel";
import { AskMatch } from "../components/AskMatch";
import { LeaderboardTable } from "../components/LeaderboardTable";
import { InningsSummary } from "../components/InningsSummary";
import { LoadingState, ErrorState, EmptyState } from "../components/StateViews";
import { useOnlineStatus } from "../hooks/useOnlineStatus";
import {
  cacheMatchScorecard,
  readCachedMatchScorecard
} from "../lib/offlineCache";
import type {
  Ball,
  InningsSummary as InningsSummaryData,
  MatchDetail
} from "../types";

export function normalizeMatchDetail(value: unknown): MatchDetail | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const match = value as Partial<MatchDetail>;
  if (typeof match.id !== "string") {
    return null;
  }

  const normalizeInnings = (
    innings: InningsSummaryData
  ): InningsSummaryData => ({
    ...innings,
    bowlers: Array.isArray(innings.bowlers) ? innings.bowlers : []
  });

  const innings = Array.isArray(match.innings)
    ? match.innings.map(normalizeInnings)
    : [];
  const balls = Array.isArray(match.balls) ? (match.balls as Ball[]) : [];
  const currentScore =
    typeof match.currentScore === "object" && match.currentScore !== null
      ? normalizeInnings(match.currentScore)
      : null;

  return {
    id: match.id,
    title: typeof match.title === "string" ? match.title : "Match",
    status: match.status ?? "SCHEDULED",
    currentInnings:
      typeof match.currentInnings === "number" ? match.currentInnings : 1,
    inningsLimit:
      typeof match.inningsLimit === "number" ? match.inningsLimit : 2,
    maxOvers: typeof match.maxOvers === "number" ? match.maxOvers : null,
    createdAt:
      typeof match.createdAt === "string"
        ? match.createdAt
        : new Date(0).toISOString(),
    innings,
    currentScore,
    balls
  };
}

export function MatchCentrePage() {
  const { id = "" } = useParams();
  const detail = useQuery({
    queryKey: ["match", id],
    queryFn: () => api.match(id),
    enabled: Boolean(id),
    refetchInterval: 20_000
  });
  const leaderboard = useQuery({
    queryKey: ["leaderboard", id],
    queryFn: () => api.leaderboard(id),
    enabled: Boolean(id),
    refetchInterval: 15_000
  });
  const live = useMatchSocket(id);
  const online = useOnlineStatus();
  const cached = useMemo(() => readCachedMatchScorecard(id), [id]);
  const matchData = normalizeMatchDetail(
    detail.data ?? (!online ? (cached?.match ?? null) : null)
  );

  const match = useMemo(() => {
    if (!matchData) return null;
    const merged = new Map(matchData.balls.map((ball) => [ball.seq, ball]));
    for (const ball of live.balls) merged.set(ball.seq, ball);
    const balls = [...merged.values()].sort(
      (left, right) => right.seq - left.seq
    );
    const currentBalls = balls.filter(
      (ball) => ball.innings === matchData.currentInnings
    );
    const base = matchData.currentScore;
    if (!base) return { ...matchData, balls };

    const totalRuns =
      base.totalRuns +
      currentBalls
        .filter((ball) => ball.seq > 0)
        .reduce((sum, ball) => sum + ball.totalRuns, 0) -
      matchData.balls
        .filter((ball) => ball.innings === matchData.currentInnings)
        .reduce((sum, ball) => sum + ball.totalRuns, 0);
    const wicketCount =
      base.wickets +
      currentBalls.filter((ball) => ball.isWicket).length -
      matchData.balls.filter(
        (ball) => ball.innings === matchData.currentInnings && ball.isWicket
      ).length;
    const latest = currentBalls[0];
    const legalBalls =
      base.legalBalls +
      currentBalls.filter((ball) => ball.isLegal).length -
      matchData.balls.filter(
        (ball) => ball.innings === matchData.currentInnings && ball.isLegal
      ).length;
    const overs = `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
    const runRate =
      legalBalls === 0 ? 0 : Math.round((totalRuns * 600) / legalBalls) / 100;

    return {
      ...matchData,
      balls,
      currentScore: {
        ...base,
        totalRuns,
        wickets: wicketCount,
        legalBalls,
        overs,
        runRate,
        striker: latest?.batsman ?? base.striker
      }
    };
  }, [matchData, live.balls]);

  useEffect(() => {
    if (match && online) {
      cacheMatchScorecard(match);
    }
  }, [match, online]);

  if (detail.isLoading && !matchData) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 py-6">
        <LoadingState label="Loading match centre..." />
      </div>
    );
  }
  if (detail.isError && !matchData) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 py-6">
        <ErrorState
          message={
            detail.error instanceof Error
              ? detail.error.message
              : "Match data is unavailable."
          }
          onRetry={() => void detail.refetch()}
        />
      </div>
    );
  }
  if (!match) {
    return (
      <div className="mx-auto max-w-[1440px] px-4 py-6">
        <EmptyState
          title="Match not found"
          message="The requested match is unavailable."
        />
      </div>
    );
  }

  const completedInnings = [...match.innings]
    .filter((innings) => innings.status === "COMPLETED")
    .sort((left, right) => right.inningsNumber - left.inningsNumber)[0];
  const isCached = !detail.data && Boolean(cached);

  return (
    <div className="mx-auto max-w-[1440px] px-4 py-5 lg:px-8">
      {!online && (
        <div
          className="mb-4 flex items-center justify-between rounded-2xl border border-amber-400/20 bg-amber-400/10 px-4 py-3 text-sm"
          role="status"
        >
          <span className="font-bold text-amber-200">You are offline</span>
          <span className="text-xs text-amber-100/70">
            {isCached
              ? "Showing the last cached scorecard"
              : "Waiting for connection"}
          </span>
        </div>
      )}
      {online && live.reconnecting && (
        <div
          className="mb-4 rounded-2xl border border-emerald-400/20 bg-emerald-400/10 px-4 py-3 text-sm text-emerald-200"
          role="status"
        >
          Reconnecting to live scores and replaying missed balls...
        </div>
      )}
      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(320px,.75fr)]">
        <div className="space-y-4">
          <Scoreboard match={match} cached={isCached} />
          <BallFeed
            balls={match.balls}
            commentary={live.commentary}
            connected={live.connected}
            reconnecting={live.reconnecting}
            cached={isCached}
          />
        </div>
        <aside className="space-y-4">
          {completedInnings ? (
            <InningsSummary
              matchId={id}
              inningsNumber={completedInnings.inningsNumber}
            />
          ) : null}
          <PredictionPanel match={match} />
          <ChatPanel matchId={id} liveMessages={live.chat} />
          <AskMatch matchId={id} />
          <section
            className="panel rounded-3xl p-5"
            aria-label="Match leaderboard"
          >
            <h2 className="mb-3 font-black">Leaderboard</h2>
            {leaderboard.isLoading ? (
              <LoadingState label="Loading leaderboard..." />
            ) : leaderboard.isError ? (
              <p className="text-sm text-red-300">
                {leaderboard.error instanceof Error
                  ? leaderboard.error.message
                  : "Leaderboard unavailable"}
              </p>
            ) : (
              <LeaderboardTable
                entries={leaderboard.data?.leaderboard ?? []}
                compact
              />
            )}
          </section>
        </aside>
      </div>
    </div>
  );
}
