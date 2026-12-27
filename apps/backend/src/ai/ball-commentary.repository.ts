import type { BallRecord } from "../matches/match-repository.js";

export interface ClaimedBallCommentaryJob {
  id: string;
  claimToken: string;
  attempts: number;
  ball: BallRecord;
  generatedCommentary: string | null;
}

export interface BallCommentaryRepository {
  claimNext(
    leaseDurationMs: number,
    maxAttempts: number
  ): Promise<ClaimedBallCommentaryJob | null>;
  saveGenerated(
    jobId: string,
    claimToken: string,
    commentary: string
  ): Promise<boolean>;
  complete(jobId: string, claimToken: string): Promise<boolean>;
  retry(
    jobId: string,
    claimToken: string,
    nextAttemptAt: Date,
    attempts: number,
    maxAttempts: number
  ): Promise<void>;
}
