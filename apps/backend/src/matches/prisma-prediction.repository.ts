import { PrismaClient } from "../generated/prisma/client.js";
import {
  DuplicatePredictionError,
  PredictionMatchNotFoundError,
  PredictionNotAllowedError,
  PredictionOverStartedError,
  type LeaderboardEntry,
  type PredictionRecord,
  type PredictionRepository,
  type SubmitPredictionInput
} from "./prediction-repository.js";
import { rankLeaderboard } from "./predictions.service.js";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export class PrismaPredictionRepository implements PredictionRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async submitPrediction(
    matchId: string,
    userId: string,
    input: SubmitPredictionInput
  ): Promise<PredictionRecord> {
    try {
      return await this.prisma.$transaction(async (transaction) => {
        await transaction.$queryRaw`
          SELECT "id" FROM "Match" WHERE "id" = ${matchId} FOR UPDATE
        `;

        const match = await transaction.match.findUnique({
          where: { id: matchId },
          include: { innings: true }
        });
        if (!match) {
          throw new PredictionMatchNotFoundError();
        }
        if (match.status === "COMPLETED" || match.status === "ABANDONED") {
          throw new PredictionNotAllowedError(
            "Predictions are not accepted for a completed match."
          );
        }
        if (input.innings > match.inningsLimit) {
          throw new PredictionNotAllowedError(
            "The requested innings is outside this match."
          );
        }
        if (match.maxOvers !== null && input.over > match.maxOvers) {
          throw new PredictionNotAllowedError(
            "The requested over is outside this match."
          );
        }

        const innings = match.innings.find(
          (entry) => entry.inningsNumber === input.innings
        );
        if (innings?.status === "COMPLETED") {
          throw new PredictionNotAllowedError(
            "Predictions are not accepted for a completed innings."
          );
        }

        const storedOver = input.over - 1;
        const [firstBall, overResult] = await Promise.all([
          transaction.ball.findFirst({
            where: {
              matchId,
              innings: input.innings,
              overNumber: storedOver
            },
            select: { id: true }
          }),
          transaction.overResult.findUnique({
            where: {
              matchId_innings_over: {
                matchId,
                innings: input.innings,
                over: storedOver
              }
            },
            select: { id: true }
          })
        ]);
        if (firstBall || overResult) {
          throw new PredictionOverStartedError();
        }

        return transaction.prediction.create({
          data: {
            userId,
            matchId,
            innings: input.innings,
            over: input.over,
            bucket: input.bucket
          }
        });
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new DuplicatePredictionError();
      }
      throw error;
    }
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[] | null> {
    return this.prisma.$transaction(async (transaction) => {
      const match = await transaction.match.findUnique({
        where: { id: matchId },
        select: { id: true }
      });
      if (!match) {
        return null;
      }

      const groupedPredictions = await transaction.prediction.groupBy({
        by: ["userId", "points"],
        where: { matchId },
        _count: { id: true }
      });
      const totals = new Map<
        string,
        {
          totalPoints: number;
          correctPredictions: number;
          totalPredictions: number;
        }
      >();
      for (const group of groupedPredictions) {
        const current = totals.get(group.userId) ?? {
          totalPoints: 0,
          correctPredictions: 0,
          totalPredictions: 0
        };
        current.totalPoints += group.points * group._count.id;
        current.totalPredictions += group._count.id;
        if (group.points === 10) {
          current.correctPredictions += group._count.id;
        }
        totals.set(group.userId, current);
      }

      const users = await transaction.user.findMany({
        where: { id: { in: [...totals.keys()] } },
        select: { id: true, name: true }
      });
      const names = new Map(users.map((user) => [user.id, user.name]));
      const candidates = [...totals.entries()].map(([userId, score]) => ({
        userId,
        name: names.get(userId) ?? "",
        ...score
      }));

      return rankLeaderboard(candidates);
    });
  }
}
