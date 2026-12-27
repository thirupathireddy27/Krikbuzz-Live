import cors from "cors";
import express, { type ErrorRequestHandler } from "express";
import { createAuthenticate, requireRole } from "./auth/auth.middleware.js";
import { createAuthRouter } from "./auth/auth.routes.js";
import type { UserRepository } from "./auth/user-repository.js";
import { createMatchesRouter } from "./matches/matches.routes.js";
import type { MatchRepository } from "./matches/match-repository.js";
import type { DemoMatchSimulator } from "./matches/demo-match-simulator.js";
import type { BallPubSub } from "./matches/ball-pubsub.js";
import type { PredictionRepository } from "./matches/prediction-repository.js";
import { createChatRouter, type ChatServices } from "./chat/chat.routes.js";
import {
  createAskMatchRouter,
  type AskMatchRouteServices
} from "./ai/ask.routes.js";
import {
  createInningsSummaryRouter,
  type InningsSummaryRouteServices
} from "./ai/innings-summary.routes.js";

export interface AppOptions {
  users: UserRepository;
  matches?: MatchRepository;
  simulator?: Pick<DemoMatchSimulator, "start">;
  ballPublisher?: Pick<BallPubSub, "publish">;
  predictions?: PredictionRepository;
  chat?: ChatServices;
  askMatch?: AskMatchRouteServices;
  inningsSummaries?: InningsSummaryRouteServices;
  jwtSecret: string;
  tokenTtlSeconds?: number;
  corsOrigin?: string;
}

export function createApp({
  users,
  matches,
  simulator,
  ballPublisher,
  predictions,
  chat,
  askMatch,
  inningsSummaries,
  jwtSecret,
  tokenTtlSeconds = 900,
  corsOrigin = "http://localhost:5173"
}: AppOptions) {
  if (Buffer.byteLength(jwtSecret, "utf8") < 32) {
    throw new Error("JWT secret must be at least 32 bytes.");
  }

  const app = express();
  const corsOrigins = corsOrigin
    .split(",")
    .map((origin) => origin.trim())
    .map((origin) => origin.replace(/\/+$/u, "").toLowerCase())
    .concat([
      "https://krikbuzz-frontend-production.up.railway.app",
      "https://krikbuzz-frontend.up.railway.app"
    ])
    .filter(Boolean);
  const corsMiddleware = cors({
    origin(origin, callback) {
      const normalizedOrigin = origin
        ?.trim()
        .replace(/\/+$/u, "")
        .toLowerCase();
      if (
        !origin ||
        corsOrigins.includes("*") ||
        (normalizedOrigin && corsOrigins.includes(normalizedOrigin))
      ) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "Authorization", "Idempotency-Key"]
  });
  app.use(corsMiddleware);
  app.options(/.*/, corsMiddleware);
  app.use(express.json());

  app.get("/api/health", (_request, response) => {
    response.json({ status: "ok" });
  });

  app.use("/api/auth", createAuthRouter(users, jwtSecret, tokenTtlSeconds));

  if (matches) {
    app.use(
      "/api/matches",
      createMatchesRouter(
        matches,
        users,
        jwtSecret,
        simulator,
        ballPublisher,
        predictions
      )
    );
    if (chat) {
      app.use(
        "/api/matches",
        createChatRouter(matches, users, jwtSecret, chat)
      );
    }
    if (askMatch) {
      app.use("/api/matches", createAskMatchRouter(users, jwtSecret, askMatch));
    }
  }

  if (inningsSummaries) {
    app.use("/api/matches", createInningsSummaryRouter(inningsSummaries));
  }

  app.get(
    "/api/admin/health",
    createAuthenticate(users, jwtSecret),
    requireRole("ADMIN"),
    (_request, response) => {
      response.json({ status: "ok" });
    }
  );

  app.use((_request, response) => {
    response.status(404).json({
      error: {
        code: "NOT_FOUND",
        message: "The requested resource was not found."
      }
    });
  });

  const errorHandler: ErrorRequestHandler = (
    error,
    _request,
    response,
    next
  ) => {
    if (response.headersSent) {
      next(error);
      return;
    }

    if (
      typeof error === "object" &&
      error !== null &&
      "type" in error &&
      error.type === "entity.parse.failed"
    ) {
      response.status(400).json({
        error: {
          code: "INVALID_JSON",
          message: "Request body must contain valid JSON."
        }
      });
      return;
    }

    console.error("Unhandled API error:", error);
    response.status(500).json({
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred."
      }
    });
  };

  app.use(errorHandler);

  return app;
}
