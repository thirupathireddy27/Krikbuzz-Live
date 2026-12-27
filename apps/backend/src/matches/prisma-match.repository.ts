import { Prisma, PrismaClient } from "../generated/prisma/client.js";
import {
  scoreDelivery,
  type InningsScoreState
} from "./cricket-scoring.service.js";
import { scorePrediction } from "./predictions.service.js";
import {
  DeliveryConflictError,
  InningsNotActiveError,
  MatchNotFoundError,
  MatchNotLiveError,
  type MatchDetailsRecord,
  type MatchRecord,
  type MatchRepository,
  type RecordDeliveryCommand,
  type RecordDeliveryResult
} from "./match-repository.js";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export class PrismaMatchRepository implements MatchRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async prepareDemoMatch(): Promise<void> {
    await this.prisma.$transaction(async (transaction) => {
      let match = await transaction.match.upsert({
        where: { id: "demo" },
        update: {},
        create: {
          id: "demo",
          title: "Krikbuzz Live Demo",
          status: "LIVE",
          currentInnings: 1,
          inningsLimit: 2,
          maxOvers: 20
        }
      });

      let currentInnings = await transaction.matchInnings.findUnique({
        where: {
          matchId_inningsNumber: {
            matchId: "demo",
            inningsNumber: match.currentInnings
          }
        }
      });

      if (
        match.status === "COMPLETED" ||
        currentInnings?.status === "COMPLETED"
      ) {
        const nextInnings = match.currentInnings + 1;
        currentInnings = await transaction.matchInnings.create({
          data: {
            matchId: "demo",
            inningsNumber: nextInnings,
            status: "IN_PROGRESS"
          }
        });
        match = await transaction.match.update({
          where: { id: "demo" },
          data: {
            status: "LIVE",
            currentInnings: nextInnings,
            inningsLimit: nextInnings + 1
          }
        });
      } else if (match.status !== "LIVE") {
        match = await transaction.match.update({
          where: { id: "demo" },
          data: { status: "LIVE" }
        });
      }

      if (!currentInnings) {
        await transaction.matchInnings.create({
          data: {
            matchId: "demo",
            inningsNumber: match.currentInnings,
            status: "IN_PROGRESS"
          }
        });
      }
    });
  }

  async listMatches(): Promise<MatchRecord[]> {
    const matches = await this.prisma.match.findMany({
      include: { innings: true },
      orderBy: { createdAt: "desc" }
    });

    return matches.map((match) => ({
      id: match.id,
      title: match.title,
      status: match.status,
      currentInnings: match.currentInnings,
      inningsLimit: match.inningsLimit,
      maxOvers: match.maxOvers,
      createdAt: match.createdAt,
      innings: match.innings.map((innings) => ({
        id: innings.id,
        inningsNumber: innings.inningsNumber,
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        status: innings.status,
        striker: innings.striker,
        nonStriker: innings.nonStriker
      }))
    }));
  }

  async getMatchState(id: string): Promise<MatchRecord | null> {
    const match = await this.prisma.match.findUnique({
      where: { id },
      include: { innings: true }
    });

    if (!match) {
      return null;
    }

    return {
      id: match.id,
      title: match.title,
      status: match.status,
      currentInnings: match.currentInnings,
      inningsLimit: match.inningsLimit,
      maxOvers: match.maxOvers,
      createdAt: match.createdAt,
      innings: match.innings.map((innings) => ({
        id: innings.id,
        inningsNumber: innings.inningsNumber,
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        status: innings.status,
        striker: innings.striker,
        nonStriker: innings.nonStriker
      }))
    };
  }

  async getMatch(id: string): Promise<MatchDetailsRecord | null> {
    const match = await this.prisma.match.findUnique({
      where: { id },
      include: {
        innings: true,
        balls: { orderBy: { seq: "asc" } }
      }
    });

    if (!match) {
      return null;
    }

    return {
      id: match.id,
      title: match.title,
      status: match.status,
      currentInnings: match.currentInnings,
      inningsLimit: match.inningsLimit,
      maxOvers: match.maxOvers,
      createdAt: match.createdAt,
      innings: match.innings.map((innings) => ({
        id: innings.id,
        inningsNumber: innings.inningsNumber,
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        status: innings.status,
        striker: innings.striker,
        nonStriker: innings.nonStriker
      })),
      balls: match.balls
    };
  }

  async getBalls(matchId: string, since: number) {
    const match = await this.prisma.match.findUnique({
      where: { id: matchId },
      select: { id: true }
    });

    if (!match) {
      return null;
    }

    return this.prisma.ball.findMany({
      where: { matchId, seq: { gt: since } },
      orderBy: { seq: "asc" }
    });
  }

  async recordDelivery(
    matchId: string,
    command: RecordDeliveryCommand
  ): Promise<RecordDeliveryResult> {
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
          throw new MatchNotFoundError();
        }

        const duplicate = await transaction.ball.findFirst({
          where: { matchId, idempotencyKey: command.idempotencyKey }
        });

        if (duplicate) {
          return {
            ball: duplicate,
            duplicate: true,
            match
          };
        }

        if (match.status !== "LIVE") {
          throw new MatchNotLiveError();
        }

        const innings = match.innings.find(
          (candidate) => candidate.inningsNumber === match.currentInnings
        );

        if (!innings || innings.status === "COMPLETED") {
          throw new InningsNotActiveError();
        }

        let striker = innings.striker;
        let nonStriker = innings.nonStriker;

        if (striker === null && nonStriker === null) {
          striker = command.openingStriker?.trim() || null;
          nonStriker = command.openingNonStriker?.trim() || null;
        } else if (
          striker === null ||
          nonStriker === null ||
          command.openingStriker !== undefined ||
          command.openingNonStriker !== undefined
        ) {
          throw new InningsNotActiveError();
        }

        if (!striker || !nonStriker || striker === nonStriker) {
          throw new InningsNotActiveError();
        }

        const initialState: InningsScoreState = {
          totalRuns: innings.totalRuns,
          wickets: innings.wickets,
          legalBalls: innings.legalBalls,
          striker,
          nonStriker
        };
        const scored = scoreDelivery(initialState, command, match.maxOvers);
        const previousBall = await transaction.ball.findFirst({
          where: { matchId },
          orderBy: { seq: "desc" },
          select: { seq: true }
        });
        const seq = (previousBall?.seq ?? 0) + 1;
        const ball = await transaction.ball.create({
          data: {
            matchId,
            idempotencyKey: command.idempotencyKey,
            innings: match.currentInnings,
            seq,
            overNumber: scored.overNumber,
            ballNumber: scored.ballNumber,
            batsman: scored.batsman,
            bowler: command.bowler,
            batterRuns: command.batterRuns,
            extras: command.extras,
            totalRuns: scored.totalRuns,
            extraType: command.extraType,
            isLegal: scored.isLegal,
            isWicket: scored.isWicket,
            dismissalType: scored.dismissalType,
            commentary: command.commentary ?? null
          }
        });
        await transaction.ballCommentaryJob.create({
          data: { ballId: ball.id }
        });

        await transaction.matchInnings.update({
          where: {
            matchId_inningsNumber: {
              matchId,
              inningsNumber: match.currentInnings
            }
          },
          data: {
            totalRuns: scored.state.totalRuns,
            wickets: scored.state.wickets,
            legalBalls: scored.state.legalBalls,
            striker: scored.state.striker,
            nonStriker: scored.state.nonStriker,
            status: scored.inningsComplete ? "COMPLETED" : "IN_PROGRESS"
          }
        });

        const overCompleted =
          (scored.isLegal && scored.state.legalBalls % 6 === 0) ||
          scored.inningsComplete;
        if (overCompleted) {
          const overRuns = await transaction.ball.aggregate({
            where: {
              matchId,
              innings: match.currentInnings,
              overNumber: scored.overNumber
            },
            _sum: { totalRuns: true }
          });

          await transaction.overResult.upsert({
            where: {
              matchId_innings_over: {
                matchId,
                innings: match.currentInnings,
                over: scored.overNumber
              }
            },
            create: {
              matchId,
              innings: match.currentInnings,
              over: scored.overNumber,
              totalRuns: overRuns._sum.totalRuns ?? 0
            },
            update: { totalRuns: overRuns._sum.totalRuns ?? 0 }
          });

          const completedOverRuns = overRuns._sum.totalRuns ?? 0;
          const predictions = await transaction.prediction.findMany({
            where: {
              matchId,
              innings: match.currentInnings,
              over: scored.overNumber + 1,
              scoredAt: null
            }
          });
          for (const prediction of predictions) {
            await transaction.prediction.updateMany({
              where: { id: prediction.id, scoredAt: null },
              data: {
                points: scorePrediction(prediction.bucket, completedOverRuns),
                actualRuns: completedOverRuns,
                scoredAt: new Date()
              }
            });
          }
        }

        if (scored.inningsComplete) {
          await transaction.inningsSummary.upsert({
            where: {
              matchId_inningsNumber: {
                matchId,
                inningsNumber: match.currentInnings
              }
            },
            create: {
              matchId,
              inningsNumber: match.currentInnings,
              status: "PENDING"
            },
            update: {
              status: "PENDING",
              attempts: 0,
              nextAttemptAt: new Date(),
              lockedUntil: null,
              claimToken: null,
              summary: null,
              moments: [],
              topBatter: Prisma.JsonNull,
              topBowler: Prisma.JsonNull,
              verifiedFacts: {}
            }
          });

          const nextInnings = match.currentInnings + 1;

          if (nextInnings <= match.inningsLimit) {
            await transaction.matchInnings.create({
              data: {
                matchId,
                inningsNumber: nextInnings,
                status: "IN_PROGRESS"
              }
            });
            await transaction.match.update({
              where: { id: matchId },
              data: { currentInnings: nextInnings }
            });
          } else {
            await transaction.match.update({
              where: { id: matchId },
              data: { status: "COMPLETED" }
            });
          }
        }

        const updatedMatch = await transaction.match.findUniqueOrThrow({
          where: { id: matchId },
          include: { innings: true }
        });

        return {
          ball,
          duplicate: false,
          match: updatedMatch
        };
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new DeliveryConflictError();
      }

      throw error;
    }
  }
}
