import { Router, type Response } from "express";
import { z } from "zod";
import { createAuthenticate, requireRole } from "../auth/auth.middleware.js";
import type { UserRepository } from "../auth/user-repository.js";
import type { MatchRepository } from "../matches/match-repository.js";
import type { ChatPubSub } from "./chat-pubsub.js";
import { toChatEvent } from "./chat-pubsub.js";
import {
  ChatHistoryCursorNotFoundError,
  ChatMatchNotFoundError,
  type ChatRepository
} from "./chat-repository.js";
import {
  ChatMessageRejectedError,
  ChatModerationUnavailableError,
  type ChatModerationService
} from "./chat-moderation.service.js";
import {
  ChatRateLimitUnavailableError,
  type ChatRateLimiter
} from "./chat-rate-limiter.js";

export interface ChatServices {
  repository: ChatRepository;
  moderation: ChatModerationService;
  rateLimiter: ChatRateLimiter;
  publisher: Pick<ChatPubSub, "publish">;
}

const textSchema = z
  .string()
  .transform((text) => text.trim().normalize("NFC"))
  .pipe(
    z
      .string()
      .min(1)
      .max(500)
      .refine(
        (text) =>
          !Array.from(text).some((character) => {
            const code = character.charCodeAt(0);
            return (
              code <= 0x08 ||
              code === 0x0b ||
              code === 0x0c ||
              (code >= 0x0e && code <= 0x1f) ||
              code === 0x7f
            );
          }),
        "Message contains unsupported control characters."
      )
  );

const chatRequestSchema = z.object({ text: textSchema }).strict();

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

function parseHistoryQuery(
  query: Record<string, unknown>
): { limit: number; before: string | undefined } | { error: string } {
  const rawLimit = query.limit ?? "50";
  const rawBefore = query.before;
  if (
    typeof rawLimit !== "string" ||
    !/^\d+$/.test(rawLimit) ||
    (typeof rawBefore === "string" && rawBefore.length > 200) ||
    (rawBefore !== undefined && typeof rawBefore !== "string")
  ) {
    return { error: "limit and before are invalid." };
  }
  const limit = Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
    return { error: "limit must be an integer between 1 and 100." };
  }
  return {
    limit,
    before: typeof rawBefore === "string" ? rawBefore : undefined
  };
}

export function createChatRouter(
  matches: MatchRepository,
  users: UserRepository,
  jwtSecret: string,
  services: ChatServices
): Router {
  const router = Router();

  router.get("/:id/chat", async (request, response, next) => {
    const query = parseHistoryQuery(request.query);
    if ("error" in query) {
      sendValidationError(response, { query: [query.error] });
      return;
    }

    const matchId = request.params.id;
    if (typeof matchId !== "string") {
      response.status(400).json({
        error: { code: "INVALID_MATCH_ID", message: "Match ID is invalid." }
      });
      return;
    }

    try {
      const page = await services.repository.getHistory(
        matchId,
        query.limit,
        query.before
      );
      if (!page) {
        response.status(404).json({
          error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
        });
        return;
      }
      response.json(page);
    } catch (error) {
      if (error instanceof ChatHistoryCursorNotFoundError) {
        sendValidationError(response, { before: [error.message] });
      } else {
        next(error);
      }
    }
  });

  router.post(
    "/:id/chat",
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

      const parsed = chatRequestSchema.safeParse(request.body);
      if (!parsed.success) {
        sendValidationError(response, parsed.error.flatten().fieldErrors);
        return;
      }

      try {
        const match = await matches.getMatchState(matchId);
        if (!match) {
          response.status(404).json({
            error: { code: "MATCH_NOT_FOUND", message: "Match not found." }
          });
          return;
        }

        const rateLimit = await services.rateLimiter.consume(userId);
        if (!rateLimit.allowed) {
          const retryAfterSeconds = Math.ceil(rateLimit.retryAfterMs / 1000);
          response.setHeader("Retry-After", String(retryAfterSeconds));
          response.status(429).json({
            error: {
              code: "CHAT_RATE_LIMITED",
              message: "You are sending messages too quickly.",
              retryAfterSeconds
            }
          });
          return;
        }

        await services.moderation.moderate(parsed.data.text);
        const message = await services.repository.createMessage(
          matchId,
          userId,
          parsed.data.text
        );
        await services.publisher.publish(toChatEvent(message));
        response.status(201).json({ message });
      } catch (error) {
        if (error instanceof ChatMessageRejectedError) {
          response.status(422).json({
            error: {
              code: "CHAT_MESSAGE_REJECTED",
              message: "The message does not meet chat guidelines."
            }
          });
        } else if (
          error instanceof ChatModerationUnavailableError ||
          error instanceof ChatRateLimitUnavailableError
        ) {
          response.status(503).json({
            error: {
              code: "CHAT_SERVICE_UNAVAILABLE",
              message:
                error instanceof ChatModerationUnavailableError
                  ? "Chat moderation is temporarily unavailable. Please try again."
                  : "Chat rate limiting is temporarily unavailable. Please try again."
            }
          });
        } else if (error instanceof ChatMatchNotFoundError) {
          response.status(404).json({
            error: { code: "MATCH_NOT_FOUND", message: error.message }
          });
        } else {
          next(error);
        }
      }
    }
  );

  return router;
}
