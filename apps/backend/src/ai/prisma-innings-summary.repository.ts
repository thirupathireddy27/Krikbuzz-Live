import { randomUUID } from "node:crypto";
import { Prisma, type PrismaClient } from "../generated/prisma/client.js";
import type { BallRecord } from "../matches/match-repository.js";
import {
  buildVerifiedInningsFacts,
  type InningsSummaryRecord,
  type InningsSummaryMoment,
  type InningsSummaryStats,
  type VerifiedInningsFacts
} from "./innings-summary.service.js";
import type {
  ClaimedInningsSummaryJob,
  InningsSummaryRepository
} from "./innings-summary-repository.js";

function jsonObject(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function parseStats(value: unknown): InningsSummaryStats | null {
  const record = jsonObject(value);
  return typeof record.name === "string" && typeof record.runs === "number"
    ? (record as unknown as InningsSummaryStats)
    : null;
}

function parseMoments(value: unknown): InningsSummaryMoment[] {
  if (!Array.isArray(value)) {
    return [];
  }
  return value.flatMap((entry) => {
    const record = jsonObject(entry);
    if (
      typeof record.kind !== "string" ||
      typeof record.title !== "string" ||
      typeof record.detail !== "string"
    ) {
      return [];
    }
    if (
      record.kind !== "high_run" &&
      record.kind !== "wicket" &&
      record.kind !== "innings_end" &&
      record.kind !== "top_batter"
    ) {
      return [];
    }
    return [
      {
        kind: record.kind,
        title: record.title,
        detail: record.detail,
        seq:
          typeof record.seq === "number" && Number.isSafeInteger(record.seq)
            ? record.seq
            : null
      }
    ];
  });
}

export class PrismaInningsSummaryRepository implements InningsSummaryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async get(
    matchId: string,
    inningsNumber: number
  ): Promise<InningsSummaryRecord | null> {
    const row = await this.prisma.inningsSummary.findUnique({
      where: {
        matchId_inningsNumber: { matchId, inningsNumber }
      }
    });
    if (!row) {
      return null;
    }
    const facts = jsonObject(
      row.verifiedFacts
    ) as unknown as VerifiedInningsFacts;
    return {
      matchId: row.matchId,
      inningsNumber: row.inningsNumber,
      status: row.status,
      summary: row.summary,
      moments: parseMoments(row.moments),
      topBatter: parseStats(row.topBatter),
      topBowler: parseStats(row.topBowler),
      verifiedFacts: facts,
      updatedAt: row.updatedAt
    };
  }

  async claimNext(
    leaseDurationMs: number,
    maxAttempts: number
  ): Promise<ClaimedInningsSummaryJob | null> {
    const now = new Date();
    await this.prisma.inningsSummary.updateMany({
      where: {
        attempts: { gte: maxAttempts },
        OR: [
          { status: "PENDING", nextAttemptAt: { lte: now } },
          { status: "PROCESSING", lockedUntil: { lte: now } }
        ]
      },
      data: { status: "FAILED", lockedUntil: null, claimToken: null }
    });

    const candidate = await this.prisma.inningsSummary.findFirst({
      where: {
        attempts: { lt: maxAttempts },
        OR: [
          { status: "PENDING", nextAttemptAt: { lte: now } },
          { status: "PROCESSING", lockedUntil: { lte: now } }
        ]
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }]
    });
    if (!candidate) {
      return null;
    }

    const eligibility =
      candidate.status === "PENDING"
        ? { status: "PENDING" as const, nextAttemptAt: { lte: now } }
        : { status: "PROCESSING" as const, lockedUntil: { lte: now } };
    const claimToken = randomUUID();
    const claimed = await this.prisma.inningsSummary.updateMany({
      where: { id: candidate.id, ...eligibility },
      data: {
        status: "PROCESSING",
        attempts: { increment: 1 },
        lockedUntil: new Date(now.getTime() + leaseDurationMs),
        claimToken
      }
    });
    if (claimed.count !== 1) {
      return null;
    }

    const innings = await this.prisma.matchInnings.findUnique({
      where: {
        matchId_inningsNumber: {
          matchId: candidate.matchId,
          inningsNumber: candidate.inningsNumber
        }
      }
    });
    if (!innings) {
      await this.retry(
        candidate.id,
        claimToken,
        new Date(now.getTime() + 5000),
        candidate.attempts + 1,
        maxAttempts
      );
      return null;
    }

    const rows = await this.prisma.ball.findMany({
      where: {
        matchId: candidate.matchId,
        innings: candidate.inningsNumber
      },
      orderBy: { seq: "asc" }
    });
    const balls: BallRecord[] = rows.map((row) => ({ ...row }));
    const facts = buildVerifiedInningsFacts(
      candidate.matchId,
      candidate.inningsNumber,
      {
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls
      },
      balls
    );

    return {
      id: candidate.id,
      claimToken,
      attempts: candidate.attempts + 1,
      matchId: candidate.matchId,
      inningsNumber: candidate.inningsNumber,
      facts
    };
  }

  async complete(
    jobId: string,
    claimToken: string,
    summary: string,
    moments: InningsSummaryMoment[],
    topBatter: InningsSummaryStats | null,
    topBowler: InningsSummaryStats | null,
    verifiedFacts: VerifiedInningsFacts
  ): Promise<boolean> {
    const completed = await this.prisma.inningsSummary.updateMany({
      where: { id: jobId, status: "PROCESSING", claimToken },
      data: {
        status: "COMPLETED",
        summary,
        moments: moments as unknown as Prisma.InputJsonValue,
        topBatter: topBatter
          ? (topBatter as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        topBowler: topBowler
          ? (topBowler as unknown as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        verifiedFacts: verifiedFacts as unknown as Prisma.InputJsonValue,
        lockedUntil: null,
        claimToken: null
      }
    });
    return completed.count === 1;
  }

  async retry(
    jobId: string,
    claimToken: string,
    nextAttemptAt: Date,
    attempts: number,
    maxAttempts: number
  ): Promise<void> {
    await this.prisma.inningsSummary.updateMany({
      where: { id: jobId, status: "PROCESSING", claimToken },
      data: {
        status: attempts >= maxAttempts ? "FAILED" : "PENDING",
        nextAttemptAt,
        lockedUntil: null,
        claimToken: null
      }
    });
  }
}
