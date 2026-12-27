import { Router, type Response } from "express";
import { z } from "zod";
import { createAuthenticate, requireRole } from "../auth/auth.middleware.js";
import {
  DISMISSAL_TYPES,
  EXTRA_TYPES,
  ScoringError,
  type BallForSummary,
  summarizeInnings
} from "./cricket-scoring.service.js";
import type { UserRepository } from "../auth/user-repository.js";
import type { DemoMatchSimulator } from "./demo-match-simulator.js";
import type { BallPubSub } from "./ball-pubsub.js";
import { toBallEvent } from "./ball-pubsub.js";
import { PREDICTION_BUCKETS } from "./predictions.service.js";
import type { PredictionRepository } from "./prediction-repository.js";
import {
  DuplicatePredictionError,
  PredictionMatchNotFoundError,
  PredictionNotAllowedError,
  PredictionOverStartedError
} from "./prediction-repository.js";
import {
  DeliveryConflictError,
  InningsNotActiveError,
  MatchNotFoundError,
  MatchNotLiveError,
  type MatchRecord,
  type MatchRepository
} from "./match-repository.js";

const deliverySchema = z
  .object({
    bowler: z.string().trim().min(1).max(100),
    openingStriker: z.string().trim().min(1).max(100).optional(),
    openingNonStriker: z.string().trim().min(1).max(100).optional(),
    batterRuns: z.number().int().min(0).max(100).default(0),
    extras: z.number().int().min(0).max(100).default(0),
    extraType: z.enum(EXTRA_TYPES).default("NONE"),
    isWicket: z.boolean().default(false),
    dismissalType: z.enum(DISMISSAL_TYPES).optional(),
    dismissedBatter: z.string().trim().min(1).max(100).optional(),
    nextBatter: z.string().trim().min(1).max(100).optional(),
    commentary: z.string().max(3000).optional()
  })
  .strict()
  .refine(
    ({ openingStriker, openingNonStriker }) =>
      (openingStriker === undefined) === (openingNonStriker === undefined),
    {
      path: ["openingNonStriker"],
      message: "openingStriker and openingNonStriker must be provided together."
    }
  );

const predictionSchema = z
  .object({
    innings: z.number().int().min(1),
    over: z.number().int().min(1),
    bucket: z.enum(PREDICTION_BUCKETS)
  })
  .strict();

function sendValidationError(
  response: Response,
  details: Record<string, string[] | undefined>
) {
  response.status(400).json({
    error: {
      code: "VALIDATION_ERROR",
      message: "The request is invalid.",
      details
    }
  });
}

function summarizeMatch(match: MatchRecord, balls: BallForSummary[]) {
  const innings = match.innings.map((entry) => summarizeInnings(entry, balls));

  return {
    id: match.id,
    title: match.title,
    status: match.status,
    currentInnings: match.currentInnings,
    inningsLimit: match.inningsLimit,
    maxOvers: match.maxOvers,
    createdAt: match.createdAt,
    innings,
    currentScore:
      innings.find((entry) => entry.inningsNumber === match.currentInnings) ??
      null
  };
}

export function createMatchesRouter(
  matches: MatchRepository,
  users: UserRepository,
  jwtSecret: string,
  simulator?: Pick<DemoMatchSimulator, "start">,
  ballPublisher?: Pick<BallPubSub, "publish">,
  predictions?: PredictionRepository
): Router {
  const router = Router();

  router.get("/", async (_request, response, next) => {
    try {
      const availableMatches = await matches.listMatches();
      response.json(availableMatches.map((match) => summarizeMatch(match, [])));
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/balls", async (request, response, next) => {
    const rawSince = request.query.since ?? "0";
    const sinceText = typeof rawSince === "string" ? rawSince : "";
    const since = Number(sinceText);

    if (!/^\d+$/.test(sinceText) || !Number.isSafeInteger(since) || since < 0) {
      sendValidationError(response, {
        since: ["since must be a non-negative integer."]
      });
      return;
    }

    try {
      const balls = await matches.getBalls(request.params.id, since);

      if (!balls) {
        response.status(404).json({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
        });
        return;
      }

      response.json({ balls });
    } catch (error) {
      next(error);
    }
  });

  router.get("/:id/leaderboard", async (request, response, next) => {
    if (!predictions) {
      response.status(503).json({
        error: {
          code: "PREDICTIONS_UNAVAILABLE",
          message: "Prediction services are unavailable."
        }
      });
      return;
    }

    try {
      const leaderboard = await predictions.getLeaderboard(request.params.id);
      if (leaderboard === null) {
        response.status(404).json({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
        });
        return;
      }
      response.json({ leaderboard });
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/:id/predictions",
    createAuthenticate(users, jwtSecret),
    requireRole("FAN"),
    async (request, response, next) => {
      if (!predictions) {
        response.status(503).json({
          error: {
            code: "PREDICTIONS_UNAVAILABLE",
            message: "Prediction services are unavailable."
          }
        });
        return;
      }

      const matchId = request.params.id;
      const userId = request.authUser?.id;
      if (typeof matchId !== "string" || !userId) {
        response.status(401).json({
          error: {
            code: "AUTH_TOKEN_REQUIRED",
            message: "Authentication is required."
          }
        });
        return;
      }

      const parsed = predictionSchema.safeParse(request.body);
      if (!parsed.success) {
        sendValidationError(response, parsed.error.flatten().fieldErrors);
        return;
      }

      try {
        const prediction = await predictions.submitPrediction(
          matchId,
          userId,
          parsed.data
        );
        response.status(201).json({ prediction });
      } catch (error) {
        if (error instanceof PredictionMatchNotFoundError) {
          response.status(404).json({
            error: { code: "MATCH_NOT_FOUND", message: error.message }
          });
        } else if (error instanceof PredictionOverStartedError) {
          response.status(409).json({
            error: { code: "PREDICTION_LOCKED", message: error.message }
          });
        } else if (error instanceof DuplicatePredictionError) {
          response.status(409).json({
            error: {
              code: "DUPLICATE_PREDICTION",
              message: error.message
            }
          });
        } else if (error instanceof PredictionNotAllowedError) {
          response.status(409).json({
            error: {
              code: "PREDICTION_NOT_ALLOWED",
              message: error.message
            }
          });
        } else {
          next(error);
        }
      }
    }
  );

  router.get("/:id", async (request, response, next) => {
    try {
      const match = await matches.getMatch(request.params.id);

      if (!match) {
        response.status(404).json({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
        });
        return;
      }

      const detail = summarizeMatch(match, match.balls);
      response.json(detail);
    } catch (error) {
      next(error);
    }
  });

  router.post(
    "/:id/simulate",
    createAuthenticate(users, jwtSecret),
    requireRole("ADMIN"),
    async (request, response, next) => {
      try {
        const matchId = request.params.id;
        if (typeof matchId !== "string") {
          response.status(404).json({
            error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
          });
          return;
        }

        const match = await matches.getMatchState(matchId);
        if (!match) {
          response.status(404).json({
            error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
          });
          return;
        }

        if (match.id !== "demo" || !simulator) {
          response.status(409).json({
            error: {
              code: "MATCH_NOT_SIMULATABLE",
              message: "Only the demo match can be simulated."
            }
          });
          return;
        }

        const started = await simulator.start(match.id);
        if (!started) {
          response.status(409).json({
            error: {
              code: "SIMULATOR_UNAVAILABLE",
              message: "The demo simulator is already owned by another server."
            }
          });
          return;
        }

        response.status(202).json({ status: "running", matchId: match.id });
      } catch (error) {
        next(error);
      }
    }
  );

  router.post(
    "/:id/balls",
    createAuthenticate(users, jwtSecret),
    requireRole("ADMIN"),
    async (request, response, next) => {
      const idempotencyKey = request.get("Idempotency-Key")?.trim();

      if (!idempotencyKey || idempotencyKey.length > 200) {
        sendValidationError(response, {
          idempotencyKey: [
            "Idempotency-Key header is required and must be at most 200 characters."
          ]
        });
        return;
      }

      const parsed = deliverySchema.safeParse(request.body);

      if (!parsed.success) {
        sendValidationError(response, parsed.error.flatten().fieldErrors);
        return;
      }

      const matchId = request.params.id;

      if (typeof matchId !== "string") {
        response.status(404).json({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
        });
        return;
      }

      try {
        const result = await matches.recordDelivery(matchId, {
          ...parsed.data,
          idempotencyKey
        });
        if (!result.duplicate && ballPublisher) {
          await ballPublisher.publish(toBallEvent(result.ball));
        }
        const responseBody = {
          ball: result.ball,
          duplicate: result.duplicate,
          ...summarizeMatch(result.match, [])
        };

        response.status(result.duplicate ? 200 : 201).json(responseBody);
      } catch (error) {
        if (error instanceof MatchNotFoundError) {
          response.status(404).json({
            error: { code: "MATCH_NOT_FOUND", message: error.message }
          });
        } else if (error instanceof MatchNotLiveError) {
          response.status(409).json({
            error: { code: "MATCH_NOT_LIVE", message: error.message }
          });
        } else if (error instanceof InningsNotActiveError) {
          response.status(409).json({
            error: { code: "INNINGS_NOT_ACTIVE", message: error.message }
          });
        } else if (error instanceof DeliveryConflictError) {
          response.status(409).json({
            error: { code: "DELIVERY_CONFLICT", message: error.message }
          });
        } else if (error instanceof ScoringError) {
          sendValidationError(response, { delivery: [error.message] });
        } else {
          next(error);
        }
      }
    }
  );

  return router;
}
