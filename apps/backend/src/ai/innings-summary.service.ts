import type { BallRecord } from "../matches/match-repository.js";
import {
  formatOvers,
  calculateRunRate
} from "../matches/cricket-scoring.service.js";

export interface InningsSummaryStats {
  name: string;
  runs: number;
  balls?: number;
  wickets?: number;
  runsConceded?: number;
  overs?: string;
  economy?: number;
}

export interface InningsSummaryMoment {
  kind: "high_run" | "wicket" | "innings_end" | "top_batter";
  title: string;
  detail: string;
  seq: number | null;
}

export interface VerifiedInningsFacts {
  matchId: string;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  runRate: number;
  topBatter: InningsSummaryStats | null;
  topBowler: InningsSummaryStats | null;
  moments: InningsSummaryMoment[];
  allowedMomentTexts: string[];
  deliveryCount: number;
}

export interface InningsSummaryRecord {
  matchId: string;
  inningsNumber: number;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  summary: string | null;
  moments: InningsSummaryMoment[];
  topBatter: InningsSummaryStats | null;
  topBowler: InningsSummaryStats | null;
  verifiedFacts: VerifiedInningsFacts;
  updatedAt: Date;
}

export interface InningsSummaryGenerator {
  generate(facts: VerifiedInningsFacts): Promise<{
    summary: string;
    moments: InningsSummaryMoment[];
  }>;
}

const bowlerCreditedDismissals = new Set([
  "BOWLED",
  "CAUGHT",
  "LBW",
  "STUMPED",
  "HIT_WICKET"
]);

export function buildVerifiedInningsFacts(
  matchId: string,
  inningsNumber: number,
  innings: {
    totalRuns: number;
    wickets: number;
    legalBalls: number;
  },
  balls: BallRecord[]
): VerifiedInningsFacts {
  const batterStats = new Map<string, { runs: number; balls: number }>();
  const bowlerStats = new Map<
    string,
    { runsConceded: number; wickets: number; legalBalls: number }
  >();

  for (const ball of balls) {
    const batter = batterStats.get(ball.batsman) ?? { runs: 0, balls: 0 };
    batter.runs += ball.batterRuns;
    batter.balls += 1;
    batterStats.set(ball.batsman, batter);

    const bowler = bowlerStats.get(ball.bowler) ?? {
      runsConceded: 0,
      wickets: 0,
      legalBalls: 0
    };
    bowler.runsConceded +=
      ball.batterRuns +
      (ball.extraType === "WIDE"
        ? ball.extras
        : ball.extraType === "NO_BALL"
          ? 1
          : 0);
    bowler.wickets += Number(
      ball.isWicket &&
        ball.dismissalType !== null &&
        bowlerCreditedDismissals.has(ball.dismissalType)
    );
    bowler.legalBalls += Number(ball.isLegal);
    bowlerStats.set(ball.bowler, bowler);
  }

  const topBatterEntry = [...batterStats.entries()].sort(
    ([nameA, statsA], [nameB, statsB]) =>
      statsB.runs - statsA.runs || nameA.localeCompare(nameB)
  )[0];
  const topBatter = topBatterEntry
    ? {
        name: topBatterEntry[0],
        runs: topBatterEntry[1].runs,
        balls: topBatterEntry[1].balls
      }
    : null;

  const topBowlerEntry = [...bowlerStats.entries()].sort(
    ([nameA, statsA], [nameB, statsB]) =>
      statsB.wickets - statsA.wickets ||
      statsA.runsConceded - statsB.runsConceded ||
      nameA.localeCompare(nameB)
  )[0];
  const topBowler = topBowlerEntry
    ? {
        name: topBowlerEntry[0],
        runs: 0,
        wickets: topBowlerEntry[1].wickets,
        runsConceded: topBowlerEntry[1].runsConceded,
        overs: formatOvers(topBowlerEntry[1].legalBalls),
        economy: calculateRunRate(
          topBowlerEntry[1].runsConceded,
          topBowlerEntry[1].legalBalls
        )
      }
    : null;

  const highestRunBall = [...balls].sort(
    (left, right) => right.totalRuns - left.totalRuns || left.seq - right.seq
  )[0];
  const firstWicket = balls.find((ball) => ball.isWicket);
  const finalBall = [...balls].sort((left, right) => right.seq - left.seq)[0];

  const moments: InningsSummaryMoment[] = [];
  if (highestRunBall) {
    moments.push({
      kind: "high_run",
      title: "Highest-run delivery",
      detail: `${highestRunBall.bowler} to ${highestRunBall.batsman}: ${highestRunBall.totalRuns} run${highestRunBall.totalRuns === 1 ? "" : "s"} on sequence ${highestRunBall.seq}.`,
      seq: highestRunBall.seq
    });
  }
  if (firstWicket) {
    moments.push({
      kind: "wicket",
      title: "First wicket",
      detail: `${firstWicket.bowler} dismissed ${firstWicket.batsman} by ${firstWicket.dismissalType?.toLowerCase().replaceAll("_", " ") ?? "a wicket"} on sequence ${firstWicket.seq}.`,
      seq: firstWicket.seq
    });
  } else if (topBatter) {
    moments.push({
      kind: "top_batter",
      title: "Top batter",
      detail: `${topBatter.name} led the innings with ${topBatter.runs} runs from ${topBatter.balls} recorded deliveries.`,
      seq: null
    });
  }
  if (finalBall) {
    moments.push({
      kind: "innings_end",
      title: "Innings-ending delivery",
      detail: `The innings ended after sequence ${finalBall.seq}, with ${innings.totalRuns}/${innings.wickets} from ${formatOvers(innings.legalBalls)} overs.`,
      seq: finalBall.seq
    });
  }

  const verifiedMoments = moments
    .filter(
      (moment, index, all) =>
        all.findIndex((candidate) => candidate.detail === moment.detail) ===
        index
    )
    .slice(0, 3);
  while (verifiedMoments.length < 3) {
    const index = verifiedMoments.length + 1;
    verifiedMoments.push({
      kind: "innings_end",
      title: `Verified innings fact ${index}`,
      detail: `Innings ${inningsNumber} recorded ${innings.totalRuns} runs for ${innings.wickets} wickets across ${formatOvers(innings.legalBalls)} overs.`,
      seq: finalBall?.seq ?? null
    });
  }

  return {
    matchId,
    inningsNumber,
    totalRuns: innings.totalRuns,
    wickets: innings.wickets,
    legalBalls: innings.legalBalls,
    overs: formatOvers(innings.legalBalls),
    runRate: calculateRunRate(innings.totalRuns, innings.legalBalls),
    topBatter,
    topBowler,
    moments: verifiedMoments,
    allowedMomentTexts: verifiedMoments.map((moment) => moment.detail),
    deliveryCount: balls.length
  };
}
