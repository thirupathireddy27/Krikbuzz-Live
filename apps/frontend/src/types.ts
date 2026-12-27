export type UserRole = "FAN" | "ADMIN";

export interface AuthUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface AuthResponse {
  token: string;
  user: AuthUser;
}

export interface InningsSummary {
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  status: "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";
  striker: string | null;
  nonStriker: string | null;
  overs: string;
  runRate: number;
  bowlers: BowlerSummary[];
}

export interface BowlerSummary {
  bowler: string;
  runsConceded: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  economy: number;
}

export interface MatchSummary {
  id: string;
  title: string;
  status: "SCHEDULED" | "LIVE" | "COMPLETED" | "ABANDONED";
  currentInnings: number;
  inningsLimit: number;
  maxOvers: number | null;
  createdAt: string;
  innings: InningsSummary[];
  currentScore: InningsSummary | null;
}

export interface Ball {
  id: string;
  matchId: string;
  innings: number;
  seq: number;
  overNumber: number;
  ballNumber: number;
  batsman: string;
  bowler: string;
  batterRuns: number;
  extras: number;
  totalRuns: number;
  extraType: "NONE" | "WIDE" | "NO_BALL" | "BYE" | "LEG_BYE" | "PENALTY";
  isLegal: boolean;
  isWicket: boolean;
  dismissalType: string | null;
  commentary: string | null;
  createdAt: string;
}

export interface MatchDetail extends MatchSummary {
  balls: Ball[];
}

export interface ChatMessage {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  text: string;
  createdAt: string;
}

export interface LeaderboardEntry {
  rank: number;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
}

export type BallSocketEvent =
  | { type: "ball"; seq: number; ball: Ball }
  | {
      type: "commentary";
      matchId: string;
      seq: number;
      commentary: string;
    }
  | {
      type: "chat";
      matchId: string;
      message: ChatMessage;
    };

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

export interface InningsSummaryResponse {
  summary: string | null;
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  inningsNumber: number;
  moments: InningsSummaryMoment[];
  topBatter: InningsSummaryStats | null;
  topBowler: InningsSummaryStats | null;
  verifiedFacts: {
    totalRuns: number;
    wickets: number;
    overs: string;
    runRate: number;
  };
  updatedAt: string;
}
