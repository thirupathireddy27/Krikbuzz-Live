import dotenv from "dotenv";
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";
import { WebSocketServer } from "ws";
import { PrismaClient } from "./generated/prisma/client.js";
import { createApp } from "./app.js";
import { GoogleGeminiClient } from "./ai/gemini-client.js";
import { GeminiAiService } from "./ai/gemini-ai.service.js";
import { DataGroundedMatchAskService } from "./ai/match-ask.service.js";
import { PrismaBallCommentaryRepository } from "./ai/prisma-ball-commentary.repository.js";
import { BallCommentaryWorker } from "./ai/ball-commentary-worker.js";
import { GeminiInningsSummaryGenerator } from "./ai/gemini-innings-summary.service.js";
import { PrismaInningsSummaryRepository } from "./ai/prisma-innings-summary.repository.js";
import { InningsSummaryWorker } from "./ai/innings-summary-worker.js";
import { RedisChatPubSub } from "./chat/chat-pubsub.js";
import { RedisChatRateLimiter } from "./chat/chat-rate-limiter.js";
import { PrismaChatRepository } from "./chat/prisma-chat.repository.js";
import { PrismaUserRepository } from "./auth/prisma-user.repository.js";
import {
  RedisBallCommentaryPubSub,
  RedisBallPubSub,
  toBallEvent
} from "./matches/ball-pubsub.js";
import { createBallWebSocketHub } from "./matches/ball-websocket-hub.js";
import { DemoMatchSimulator } from "./matches/demo-match-simulator.js";
import { PrismaMatchRepository } from "./matches/prisma-match.repository.js";
import { PrismaPredictionRepository } from "./matches/prisma-prediction.repository.js";
import { PostgresAdvisoryLock } from "./matches/postgres-advisory-lock.js";
import { createPostgresPoolConfig } from "./database-config.js";

dotenv.config();

function writePersistentLog(
  level: "info" | "error",
  message: string,
  details?: Record<string, unknown>
): void {
  const directory = process.env.LOG_DIR;
  if (!directory) {
    return;
  }
  try {
    mkdirSync(directory, { recursive: true });
    appendFileSync(
      `${directory}/backend.log`,
      `${JSON.stringify({
        timestamp: new Date().toISOString(),
        level,
        message,
        ...details
      })}\n`,
      "utf8"
    );
  } catch {
    // The Docker JSON log remains available if the optional file log cannot be written.
  }
}

function requiredEnv(name: string): string {
  const value = process.env[name];

  if (!value) {
    throw new Error(`${name} must be set.`);
  }

  return value;
}

function getJwtSecret(): string {
  const secret = requiredEnv("JWT_SECRET");

  if (
    Buffer.byteLength(secret, "utf8") < 32 ||
    secret.toLowerCase().includes("replace-this")
  ) {
    throw new Error(
      "JWT_SECRET must be a non-placeholder value of at least 32 bytes."
    );
  }

  return secret;
}

const port = Number(process.env.PORT ?? 3000);
const corsOrigin = process.env.CORS_ORIGIN ?? "http://localhost:5173";
const tokenTtlSeconds = Number(process.env.JWT_ACCESS_TOKEN_TTL_SECONDS ?? 900);
const websocketPort = Number(process.env.WS_PORT ?? 4000);

if (!Number.isSafeInteger(port) || port < 1 || port > 65535) {
  throw new Error("PORT must be a valid TCP port.");
}

if (!Number.isSafeInteger(tokenTtlSeconds) || tokenTtlSeconds < 1) {
  throw new Error("JWT_ACCESS_TOKEN_TTL_SECONDS must be a positive integer.");
}
if (
  !Number.isSafeInteger(websocketPort) ||
  websocketPort < 1 ||
  websocketPort > 65535
) {
  throw new Error("WS_PORT must be a valid TCP port.");
}

const jwtSecret = getJwtSecret();
const databaseUrl = requiredEnv("DATABASE_URL");
const postgresConfig = createPostgresPoolConfig(databaseUrl);
const adapter = new PrismaPg(postgresConfig);
const prisma = new PrismaClient({ adapter });
const matches = new PrismaMatchRepository(prisma);
const lockPool = new Pool({
  ...postgresConfig,
  max: Number(process.env.PG_POOL_MAX ?? 10),
  idleTimeoutMillis: Number(process.env.PG_IDLE_TIMEOUT_MS ?? 30000),
  connectionTimeoutMillis: Number(process.env.PG_CONNECTION_TIMEOUT_MS ?? 10000)
});
const redisUrl = process.env.REDIS_URL ?? "redis://localhost:6379";
const pubsub = new RedisBallPubSub(redisUrl);
const commentaryPubSub = new RedisBallCommentaryPubSub(redisUrl);
const chatPubSub = new RedisChatPubSub(redisUrl);
const chatRateLimiter = new RedisChatRateLimiter(redisUrl);
const askRateLimiter = new RedisChatRateLimiter(redisUrl, {
  namespace: "ask",
  limit: 5,
  windowMs: 10_000
});
const geminiAi = new GeminiAiService(
  new GoogleGeminiClient(
    process.env.GEMINI_API_KEY ?? "",
    process.env.GEMINI_MODEL ?? "gemini-2.5-flash"
  )
);
const commentaryWorker = new BallCommentaryWorker({
  repository: new PrismaBallCommentaryRepository(prisma),
  ai: geminiAi,
  publisher: commentaryPubSub
});
const inningsSummaryRepository = new PrismaInningsSummaryRepository(prisma);
const inningsSummaryWorker = new InningsSummaryWorker({
  repository: inningsSummaryRepository,
  generator: new GeminiInningsSummaryGenerator(
    new GoogleGeminiClient(
      process.env.GEMINI_API_KEY ?? "",
      process.env.GEMINI_MODEL ?? "gemini-2.5-flash"
    )
  )
});
const apiServer = createServer();
const websocketHttpServer = createServer();
const websocketServer = new WebSocketServer({
  server: websocketHttpServer,
  path: "/ws"
});
const websocketHub = createBallWebSocketHub(websocketServer, matches, pubsub, {
  chatPubSub,
  commentaryPubSub
});
const simulator = new DemoMatchSimulator({
  matches,
  lock: new PostgresAdvisoryLock(lockPool),
  onPersistedDelivery: async ({ ball }) => {
    await pubsub.publish(toBallEvent(ball));
  }
});
const app = createApp({
  users: new PrismaUserRepository(prisma),
  matches,
  predictions: new PrismaPredictionRepository(prisma),
  chat: {
    repository: new PrismaChatRepository(prisma),
    moderation: geminiAi,
    rateLimiter: chatRateLimiter,
    publisher: chatPubSub
  },
  askMatch: {
    service: new DataGroundedMatchAskService(matches, geminiAi),
    rateLimiter: askRateLimiter
  },
  inningsSummaries: {
    repository: inningsSummaryRepository
  },
  simulator,
  ballPublisher: pubsub,
  jwtSecret,
  tokenTtlSeconds,
  corsOrigin
});

apiServer.on("request", app);

let shuttingDown = false;

async function shutDown() {
  if (shuttingDown) {
    return;
  }
  shuttingDown = true;

  const cleanup = async (
    label: string,
    action: () => Promise<void>
  ): Promise<boolean> => {
    try {
      await action();
      return true;
    } catch (error) {
      console.error(`Backend ${label} shutdown failed:`, error);
      return false;
    }
  };

  let success = true;
  success =
    (await cleanup("innings summary worker", () =>
      inningsSummaryWorker.stop()
    )) && success;
  success =
    (await cleanup("commentary worker", () => commentaryWorker.stop())) &&
    success;
  success = (await cleanup("simulator", () => simulator.stop())) && success;
  success =
    (await cleanup("WebSocket hub", () => websocketHub.close())) && success;
  success =
    (await cleanup("WebSocket listener", async () => {
      if (!websocketHttpServer.listening) {
        return;
      }
      await new Promise<void>((resolve, reject) => {
        websocketHttpServer.close((error) =>
          error ? reject(error) : resolve()
        );
      });
    })) && success;
  success =
    (await cleanup("API listener", async () => {
      if (!apiServer.listening) {
        return;
      }
      await new Promise<void>((resolve, reject) => {
        apiServer.close((error) => (error ? reject(error) : resolve()));
      });
    })) && success;
  success = (await cleanup("Redis clients", () => pubsub.close())) && success;
  success =
    (await cleanup("commentary Pub/Sub clients", () =>
      commentaryPubSub.close()
    )) && success;
  success =
    (await cleanup("Chat Pub/Sub clients", () => chatPubSub.close())) &&
    success;
  success =
    (await cleanup("Chat rate limiter", () => chatRateLimiter.close())) &&
    success;
  success =
    (await cleanup("Ask rate limiter", () => askRateLimiter.close())) &&
    success;
  success = (await cleanup("PostgreSQL pool", () => lockPool.end())) && success;
  success =
    (await cleanup("Prisma client", () => prisma.$disconnect())) && success;
  if (success) {
    process.exitCode = 0;
  } else {
    process.exitCode = 1;
  }
}

async function startServers(): Promise<void> {
  await Promise.all([
    pubsub.connect(),
    commentaryPubSub.connect(),
    chatPubSub.connect(),
    chatRateLimiter.connect(),
    askRateLimiter.connect()
  ]);
  await websocketHub.ready;
  if (shuttingDown) {
    return;
  }
  await new Promise<void>((resolve, reject) => {
    apiServer.once("error", reject);
    apiServer.listen(port, () => {
      apiServer.removeListener("error", reject);
      resolve();
    });
    if (shuttingDown) {
      return;
    }
  });
  await new Promise<void>((resolve, reject) => {
    websocketHttpServer.once("error", reject);
    websocketHttpServer.listen(websocketPort, () => {
      websocketHttpServer.removeListener("error", reject);
      resolve();
    });
  });
  console.log(`Krikbuzz API listening on http://localhost:${port}`);
  writePersistentLog("info", "Backend and WebSocket listeners started.", {
    apiPort: port,
    websocketPort
  });
  console.log(
    `Krikbuzz WebSocket hub listening on ws://localhost:${websocketPort}/ws`
  );
  commentaryWorker.start();
  inningsSummaryWorker.start();
  const started = await simulator.start();
  if (!started) {
    console.warn("Demo simulator is owned by another backend instance.");
  }
}

process.once("SIGINT", () => void shutDown());
process.once("SIGTERM", () => void shutDown());

void startServers().catch((error: unknown) => {
  console.error("Backend startup failed:", error);
  if (!shuttingDown) {
    void shutDown();
  }
});
