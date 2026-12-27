import { randomUUID } from "node:crypto";
import { createClient, type RedisClientType } from "redis";

export class ChatRateLimitUnavailableError extends Error {
  constructor() {
    super("Chat rate limiting is temporarily unavailable.");
    this.name = "ChatRateLimitUnavailableError";
  }
}

export interface ChatRateLimitResult {
  allowed: boolean;
  retryAfterMs: number;
}

export interface ChatRateLimiter {
  consume(userId: string): Promise<ChatRateLimitResult>;
}

export interface RedisUserRateLimitOptions {
  namespace: string;
  limit: number;
  windowMs: number;
}

const SLIDING_WINDOW_SCRIPT = `
local window_ms = tonumber(ARGV[1])
local limit = tonumber(ARGV[2])
local member = ARGV[3]
local redis_time = redis.call('TIME')
local now_ms = (tonumber(redis_time[1]) * 1000) + math.floor(tonumber(redis_time[2]) / 1000)
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now_ms - window_ms)
local count = redis.call('ZCARD', KEYS[1])
if count >= limit then
  local oldest = redis.call('ZRANGE', KEYS[1], 0, 0, 'WITHSCORES')
  local retry_ms = window_ms - (now_ms - tonumber(oldest[2]))
  return {0, math.max(1, retry_ms)}
end
redis.call('ZADD', KEYS[1], now_ms, member)
redis.call('PEXPIRE', KEYS[1], window_ms)
return {1, 0}
`;

export class RedisChatRateLimiter implements ChatRateLimiter {
  private readonly redis: RedisClientType;
  private connection: Promise<void> | undefined;

  constructor(
    redisUrl: string,
    private readonly options: RedisUserRateLimitOptions = {
      namespace: "chat",
      limit: 5,
      windowMs: 10_000
    }
  ) {
    if (
      !/^[a-z0-9_-]+$/i.test(options.namespace) ||
      !Number.isSafeInteger(options.limit) ||
      options.limit < 1 ||
      !Number.isSafeInteger(options.windowMs) ||
      options.windowMs < 1
    ) {
      throw new Error("Rate limiter options are invalid.");
    }
    this.redis = createClient({ url: redisUrl });
    this.redis.on("error", (error) => {
      console.error("Chat rate-limit Redis error:", error);
    });
  }

  async connect(): Promise<void> {
    if (!this.connection) {
      this.connection = this.redis.connect().then(() => undefined);
    }
    try {
      await this.connection;
    } catch {
      throw new ChatRateLimitUnavailableError();
    }
  }

  async consume(userId: string): Promise<ChatRateLimitResult> {
    try {
      await this.connect();
      const result: unknown = await this.redis.eval(SLIDING_WINDOW_SCRIPT, {
        keys: [`${this.options.namespace}:rate:${userId}`],
        arguments: [
          String(this.options.windowMs),
          String(this.options.limit),
          randomUUID()
        ]
      });
      if (!Array.isArray(result) || result.length !== 2) {
        throw new ChatRateLimitUnavailableError();
      }

      const allowed = Number(result[0]);
      const retryAfterMs = Number(result[1]);
      if (
        (allowed !== 0 && allowed !== 1) ||
        !Number.isSafeInteger(retryAfterMs) ||
        retryAfterMs < 0
      ) {
        throw new ChatRateLimitUnavailableError();
      }

      return { allowed: allowed === 1, retryAfterMs };
    } catch (error) {
      if (error instanceof ChatRateLimitUnavailableError) {
        throw error;
      }
      throw new ChatRateLimitUnavailableError();
    }
  }

  async close(): Promise<void> {
    if (this.redis.isOpen) {
      await this.redis.quit();
    }
  }
}
