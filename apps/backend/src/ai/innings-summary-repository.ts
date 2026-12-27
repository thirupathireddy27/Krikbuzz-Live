import type {
  InningsSummaryRecord,
  VerifiedInningsFacts
} from "./innings-summary.service.js";

export interface ClaimedInningsSummaryJob {
  id: string;
  claimToken: string;
  attempts: number;
  matchId: string;
  inningsNumber: number;
  facts: VerifiedInningsFacts;
}

export interface InningsSummaryRepository {
  get(
    matchId: string,
    inningsNumber: number
  ): Promise<InningsSummaryRecord | null>;
  claimNext(
    leaseDurationMs: number,
    maxAttempts: number
  ): Promise<ClaimedInningsSummaryJob | null>;
  complete(
    jobId: string,
    claimToken: string,
    summary: string,
    moments: VerifiedInningsFacts["moments"],
    topBatter: VerifiedInningsFacts["topBatter"],
    topBowler: VerifiedInningsFacts["topBowler"],
    verifiedFacts: VerifiedInningsFacts
  ): Promise<boolean>;
  retry(
    jobId: string,
    claimToken: string,
    nextAttemptAt: Date,
    attempts: number,
    maxAttempts: number
  ): Promise<void>;
}
