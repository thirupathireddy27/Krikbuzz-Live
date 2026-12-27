import {
  calculateRunRate,
  formatOvers,
  summarizeInnings
} from "../matches/cricket-scoring.service.js";
import type {
  MatchDetailsRecord,
  MatchRepository
} from "../matches/match-repository.js";
import type { AskIntent, GeminiAiService } from "./gemini-ai.service.js";

export class AskMatchNotFoundError extends Error {
  constructor() {
    super("Match not found.");
    this.name = "AskMatchNotFoundError";
  }
}

export interface MatchAskService {
  ask(matchId: string, question: string): Promise<string>;
}

export class DataGroundedMatchAskService implements MatchAskService {
  constructor(
    private readonly matches: Pick<MatchRepository, "getMatch">,
    private readonly ai: Pick<GeminiAiService, "classifyAskQuestion">
  ) {}

  async ask(matchId: string, question: string): Promise<string> {
    const match = await this.matches.getMatch(matchId);
    if (!match) {
      throw new AskMatchNotFoundError();
    }
    const intent = await this.ai.classifyAskQuestion(question);
    return answerFromStoredMatchData(match, intent);
  }
}

function answerFromStoredMatchData(
  match: MatchDetailsRecord,
  intent: AskIntent
): string {
  const innings = match.innings.find(
    (entry) => entry.inningsNumber === match.currentInnings
  );
  const balls = match.balls.filter(
    (ball) => ball.innings === match.currentInnings
  );

  switch (intent) {
    case "CURRENT_SCORE":
      return innings
        ? `The current score is ${innings.totalRuns}/${innings.wickets} in ${formatOvers(innings.legalBalls)} overs.`
        : "Current score data is unavailable for this match.";
    case "TOP_SCORER":
    case "HIGHEST_INDIVIDUAL_SCORE": {
      if (balls.length === 0) {
        return "Individual scoring data is unavailable because no deliveries have been stored for the current innings.";
      }
      const scores = new Map<string, number>();
      for (const ball of balls) {
        scores.set(
          ball.batsman,
          (scores.get(ball.batsman) ?? 0) + ball.batterRuns
        );
      }
      const top = [...scores.entries()].sort(
        ([nameA, runsA], [nameB, runsB]) =>
          runsB - runsA || nameA.localeCompare(nameB)
      )[0];
      return top
        ? `${top[0]} is the leading scorer in the current innings with ${top[1]} runs.`
        : "Individual scoring data is unavailable for the current innings.";
    }
    case "WICKETS":
      if (!innings) {
        return "Wicket data is unavailable for this match.";
      }
      return innings.wickets === 1
        ? "1 wicket has fallen in the current innings."
        : `${innings.wickets} wickets have fallen in the current innings.`;
    case "RUN_RATE":
      return innings
        ? `The current run rate is ${calculateRunRate(innings.totalRuns, innings.legalBalls).toFixed(2)} runs per over.`
        : "Run-rate data is unavailable for this match.";
    case "OVERS":
      return innings
        ? `${formatOvers(innings.legalBalls)} overs have been completed in the current innings.`
        : "Overs data is unavailable for this match.";
    case "TOP_BOWLER": {
      if (!innings || balls.length === 0) {
        return "Bowling data is unavailable because no deliveries have been stored for the current innings.";
      }
      const summary = summarizeInnings(innings, balls);
      const top = [...summary.bowlers].sort(
        (left, right) =>
          right.wickets - left.wickets ||
          left.runsConceded - right.runsConceded ||
          left.bowler.localeCompare(right.bowler)
      )[0];
      return top
        ? `${top.bowler} is the leading bowler with ${top.wickets} credited wicket${top.wickets === 1 ? "" : "s"} and ${top.runsConceded} runs conceded.`
        : "Bowling data is unavailable for the current innings.";
    }
    case "RECENT_DELIVERIES": {
      const recent = [...match.balls]
        .sort((left, right) => left.seq - right.seq)
        .slice(-5);
      if (recent.length === 0) {
        return "Recent delivery data is unavailable because no deliveries have been stored.";
      }
      return `Recent deliveries: ${recent
        .map((ball) => {
          const wicket = ball.isWicket ? ", wicket" : "";
          return `${ball.bowler} to ${ball.batsman}: ${ball.totalRuns} run${ball.totalRuns === 1 ? "" : "s"}${wicket}`;
        })
        .join("; ")}.`;
    }
    case "UNSUPPORTED":
      return "I can answer questions about the current score, top scorer, highest individual score, wickets, run rate, overs, top bowler, and recent deliveries.";
  }
}
