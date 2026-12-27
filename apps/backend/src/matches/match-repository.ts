import type {
  CricketDismissalType,
  CricketExtraType
} from "./cricket-scoring.service.js";

export type MatchStatus = "SCHEDULED" | "LIVE" | "COMPLETED" | "ABANDONED";
export type InningsStatus = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";

export interface MatchInningsRecord {
  id: string;
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  status: InningsStatus;
  striker: string | null;
  nonStriker: string | null;
}

export interface MatchRecord {
  id: string;
  title: string;
  status: MatchStatus;
  currentInnings: number;
  inningsLimit: number;
  maxOvers: number | null;
  createdAt: Date;
  innings: MatchInningsRecord[];
}

export interface BallRecord {
  id: string;
  matchId: string;
  idempotencyKey: string | null;
  innings: number;
  seq: number;
  overNumber: number;
  ballNumber: number;
  batsman: string;
  bowler: string;
  batterRuns: number;
  extras: number;
  totalRuns: number;
  extraType: CricketExtraType;
  isLegal: boolean;
  isWicket: boolean;
  dismissalType: CricketDismissalType | null;
  commentary: string | null;
  createdAt: Date;
}

export interface MatchDetailsRecord extends MatchRecord {
  balls: BallRecord[];
}

export interface RecordDeliveryCommand {
  idempotencyKey: string;
  bowler: string;
  openingStriker?: string | undefined;
  openingNonStriker?: string | undefined;
  commentary?: string | undefined;
  batterRuns: number;
  extras: number;
  extraType: CricketExtraType;
  isWicket: boolean;
  dismissalType?: CricketDismissalType | undefined;
  dismissedBatter?: string | undefined;
  nextBatter?: string | undefined;
}

export interface RecordDeliveryResult {
  ball: BallRecord;
  duplicate: boolean;
  match: MatchRecord;
}

export class MatchNotFoundError extends Error {
  constructor() {
    super("Match not found.");
    this.name = "MatchNotFoundError";
  }
}

export class MatchNotLiveError extends Error {
  constructor() {
    super("Deliveries can only be recorded for a live match.");
    this.name = "MatchNotLiveError";
  }
}

export class InningsNotActiveError extends Error {
  constructor() {
    super("The current innings is not available for scoring.");
    this.name = "InningsNotActiveError";
  }
}

export class DeliveryConflictError extends Error {
  constructor(message = "The delivery conflicts with an existing delivery.") {
    super(message);
    this.name = "DeliveryConflictError";
  }
}

export interface MatchRepository {
  prepareDemoMatch(): Promise<void>;
  listMatches(): Promise<MatchRecord[]>;
  getMatchState(id: string): Promise<MatchRecord | null>;
  getMatch(id: string): Promise<MatchDetailsRecord | null>;
  getBalls(matchId: string, since: number): Promise<BallRecord[] | null>;
  recordDelivery(
    matchId: string,
    command: RecordDeliveryCommand
  ): Promise<RecordDeliveryResult>;
}
