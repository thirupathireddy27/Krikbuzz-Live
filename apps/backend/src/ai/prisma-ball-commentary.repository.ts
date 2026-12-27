import { randomUUID } from "node:crypto";
import type { PrismaClient } from "../generated/prisma/client.js";
import type {
  BallCommentaryRepository,
  ClaimedBallCommentaryJob
} from "./ball-commentary.repository.js";

export class PrismaBallCommentaryRepository implements BallCommentaryRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async claimNext(
    leaseDurationMs: number,
    maxAttempts: number
  ): Promise<ClaimedBallCommentaryJob | null> {
    const now = new Date();
    await this.prisma.ballCommentaryJob.updateMany({
      where: {
        attempts: { gte: maxAttempts },
        OR: [
          { status: "PENDING", nextAttemptAt: { lte: now } },
          { status: "PROCESSING", lockedUntil: { lte: now } }
        ]
      },
      data: { status: "FAILED", lockedUntil: null, claimToken: null }
    });

    const candidate = await this.prisma.ballCommentaryJob.findFirst({
      where: {
        attempts: { lt: maxAttempts },
        OR: [
          { status: "PENDING", nextAttemptAt: { lte: now } },
          { status: "PROCESSING", lockedUntil: { lte: now } }
        ]
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      include: { ball: true }
    });
    if (!candidate) {
      return null;
    }

    const claimToken = randomUUID();
    const eligibility =
      candidate.status === "PENDING"
        ? { status: "PENDING" as const, nextAttemptAt: { lte: now } }
        : {
            status: "PROCESSING" as const,
            lockedUntil: { lte: now }
          };
    const claimed = await this.prisma.ballCommentaryJob.updateMany({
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

    return {
      id: candidate.id,
      claimToken,
      attempts: candidate.attempts + 1,
      ball: candidate.ball,
      generatedCommentary: candidate.generatedCommentary
    };
  }

  async saveGenerated(
    jobId: string,
    claimToken: string,
    commentary: string
  ): Promise<boolean> {
    return this.prisma.$transaction(async (transaction) => {
      const claimed = await transaction.ballCommentaryJob.updateMany({
        where: { id: jobId, status: "PROCESSING", claimToken },
        data: { generatedCommentary: commentary }
      });
      if (claimed.count !== 1) {
        return false;
      }

      const job = await transaction.ballCommentaryJob.findUniqueOrThrow({
        where: { id: jobId },
        select: { ballId: true }
      });
      await transaction.ball.update({
        where: { id: job.ballId },
        data: { commentary }
      });
      return true;
    });
  }

  async complete(jobId: string, claimToken: string): Promise<boolean> {
    const completed = await this.prisma.ballCommentaryJob.updateMany({
      where: { id: jobId, status: "PROCESSING", claimToken },
      data: {
        status: "COMPLETED",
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
    await this.prisma.ballCommentaryJob.updateMany({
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
