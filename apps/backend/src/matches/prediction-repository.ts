import type { PredictionBucket } from "./predictions.service.js";

export interface SubmitPredictionInput {
  innings: number;
  over: number;
  bucket: PredictionBucket;
}

export interface PredictionRecord {
  id: string;
  userId: string;
  matchId: string;
  innings: number;
  over: number;
  bucket: string;
  points: number;
  actualRuns: number | null;
  scoredAt: Date | null;
  createdAt: Date;
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
}

export class PredictionMatchNotFoundError extends Error {
  constructor() {
    super("Match not found.");
    this.name = "PredictionMatchNotFoundError";
  }
}

export class PredictionNotAllowedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PredictionNotAllowedError";
  }
}

export class PredictionOverStartedError extends Error {
  constructor() {
    super("Predictions are locked because the over has started.");
    this.name = "PredictionOverStartedError";
  }
}

export class DuplicatePredictionError extends Error {
  constructor() {
    super("A prediction for this over has already been submitted.");
    this.name = "DuplicatePredictionError";
  }
}

export interface PredictionRepository {
  submitPrediction(
    matchId: string,
    userId: string,
    input: SubmitPredictionInput
  ): Promise<PredictionRecord>;
  getLeaderboard(matchId: string): Promise<LeaderboardEntry[] | null>;
}
