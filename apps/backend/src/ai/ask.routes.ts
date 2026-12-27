import { Router, type Response } from "express";
import { z } from "zod";
import { createAuthenticate, requireRole } from "../auth/auth.middleware.js";
import type { UserRepository } from "../auth/user-repository.js";
import {
  ChatRateLimitUnavailableError,
  type ChatRateLimiter
} from "../chat/chat-rate-limiter.js";
import { GeminiUnavailableError } from "./gemini-client.js";
import {
  AskMatchNotFoundError,
  type MatchAskService
} from "./match-ask.service.js";

const questionSchema = z
  .object({ question: z.string().trim().min(1).max(500) })
  .strict();

export interface AskMatchRouteServices {
  service: MatchAskService;
  rateLimiter: ChatRateLimiter;
}

function sendValidationError(
  response: Response,
  details: Record<string, string[] | undefined>
): void {
  response.status(400).json({
    error: {
      code: "VALIDATION_ERROR",
      message: "The request is invalid.",
      details
    }
  });
}

export function createAskMatchRouter(
  users: UserRepository,
  jwtSecret: string,
  services: AskMatchRouteServices
): Router {
  const router = Router();

  router.post(
    "/:id/ask",
    createAuthenticate(users, jwtSecret),
    requireRole("FAN"),
    async (request, response, next) => {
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

      const parsed = questionSchema.safeParse(request.body);
      if (!parsed.success) {
        sendValidationError(response, parsed.error.flatten().fieldErrors);
        return;
      }

      try {
        const rateLimit = await services.rateLimiter.consume(userId);
        if (!rateLimit.allowed) {
          const retryAfterSeconds = Math.ceil(rateLimit.retryAfterMs / 1000);
          response.setHeader("Retry-After", String(retryAfterSeconds));
          response.status(429).json({
            error: {
              code: "ASK_RATE_LIMITED",
              message: "You are asking questions too quickly.",
              retryAfterSeconds
            }
          });
          return;
        }

        const answer = await services.service.ask(
          matchId,
          parsed.data.question
        );
        response.json({ answer });
      } catch (error) {
        if (error instanceof AskMatchNotFoundError) {
          response.status(404).json({
            error: { code: "MATCH_NOT_FOUND", message: error.message }
          });
        } else if (
          error instanceof GeminiUnavailableError ||
          error instanceof ChatRateLimitUnavailableError
        ) {
          response.status(503).json({
            error: {
              code: "ASK_SERVICE_UNAVAILABLE",
              message: "Match question service is temporarily unavailable."
            }
          });
        } else {
          next(error);
        }
      }
    }
  );

  return router;
}
