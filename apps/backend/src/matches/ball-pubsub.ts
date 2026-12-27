import { createClient, type RedisClientType } from "redis";
import type { BallRecord } from "./match-repository.js";

export interface BallEvent {
  type: "ball";
  seq: number;
  ball: BallRecord;
}

export interface BallCommentaryEvent {
  type: "commentary";
  matchId: string;
  seq: number;
  commentary: string;
}

export function toBallEvent(ball: BallRecord): BallEvent {
  return { type: "ball", seq: ball.seq, ball };
}

export type BallEventHandler = (event: BallEvent) => void;

export interface BallPubSub {
  subscribe(
    matchId: string,
    handler: BallEventHandler
  ): Promise<() => Promise<void>>;
  publish(event: BallEvent): Promise<void>;
}

export interface BallCommentaryPubSub {
  subscribe(
    handler: (event: BallCommentaryEvent) => void
  ): Promise<() => Promise<void>>;
  publish(event: BallCommentaryEvent): Promise<void>;
}

export function ballChannel(matchId: string): string {
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(matchId)) {
    throw new Error("Invalid match ID.");
  }
  return `krikbuzz:balls:${matchId}`;
}

function isBallEvent(value: unknown): value is BallEvent {
  if (typeof value !== "object" || value === null || !("ball" in value)) {
    return false;
  }
  const event = value as { type?: unknown; seq?: unknown; ball?: unknown };
  if (
    event.type !== "ball" ||
    typeof event.seq !== "number" ||
    !Number.isSafeInteger(event.seq) ||
    event.seq < 1 ||
    typeof event.ball !== "object" ||
    event.ball === null
  ) {
    return false;
  }
  const ball = event.ball as { seq?: unknown; matchId?: unknown };
  return (
    ball.seq === event.seq &&
    typeof ball.matchId === "string" &&
    ball.matchId.length > 0
  );
}

export class RedisBallPubSub implements BallPubSub {
  private readonly publisher: RedisClientType;
  private readonly subscriber: RedisClientType;
  private connection: Promise<void> | undefined;
  private readonly handlers = new Map<string, Set<BallEventHandler>>();
  private readonly subscribedChannels = new Set<string>();

  constructor(redisUrl: string) {
    this.publisher = createClient({ url: redisUrl });
    this.subscriber = createClient({ url: redisUrl });
    this.publisher.on("error", (error) => {
      console.error("Redis publisher error:", error);
    });
    this.subscriber.on("error", (error) => {
      console.error("Redis subscriber error:", error);
    });
  }

  async connect(): Promise<void> {
    if (!this.connection) {
      this.connection = Promise.all([
        this.publisher.connect(),
        this.subscriber.connect()
      ]).then(() => undefined);
    }
    await this.connection;
  }

  async subscribe(
    matchId: string,
    handler: BallEventHandler
  ): Promise<() => Promise<void>> {
    await this.connect();
    const channel = ballChannel(matchId);
    const channelHandlers =
      this.handlers.get(matchId) ?? new Set<BallEventHandler>();
    channelHandlers.add(handler);
    this.handlers.set(matchId, channelHandlers);

    if (!this.subscribedChannels.has(channel)) {
      this.subscribedChannels.add(channel);
      await this.subscriber.subscribe(channel, (message) => {
        let parsed: unknown;
        try {
          parsed = JSON.parse(message);
        } catch (error) {
          console.error("Ignoring malformed Redis ball event:", error);
          return;
        }

        if (!isBallEvent(parsed)) {
          console.error("Ignoring malformed Redis ball event.");
          return;
        }
        for (const channelHandler of this.handlers.get(parsed.ball.matchId) ??
          []) {
          channelHandler(parsed);
        }
      });
    }

    return async () => {
      channelHandlers.delete(handler);
      if (channelHandlers.size === 0) {
        this.handlers.delete(matchId);
        if (this.subscribedChannels.has(channel)) {
          this.subscribedChannels.delete(channel);
          await this.subscriber.unsubscribe(channel);
        }
      }
    };
  }

  async publish(event: BallEvent): Promise<void> {
    await this.connect();
    await this.publisher.publish(
      ballChannel(event.ball.matchId),
      JSON.stringify(event)
    );
  }

  async close(): Promise<void> {
    await Promise.all([
      this.publisher.isOpen ? this.publisher.quit() : Promise.resolve(),
      this.subscriber.isOpen ? this.subscriber.quit() : Promise.resolve()
    ]);
  }
}

function isBallCommentaryEvent(value: unknown): value is BallCommentaryEvent {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const event = value as {
    type?: unknown;
    matchId?: unknown;
    seq?: unknown;
    commentary?: unknown;
  };
  return (
    event.type === "commentary" &&
    typeof event.matchId === "string" &&
    event.matchId.length > 0 &&
    typeof event.seq === "number" &&
    Number.isSafeInteger(event.seq) &&
    event.seq > 0 &&
    typeof event.commentary === "string" &&
    event.commentary.length > 0
  );
}

export class RedisBallCommentaryPubSub implements BallCommentaryPubSub {
  private readonly publisher: RedisClientType;
  private readonly subscriber: RedisClientType;
  private connection: Promise<void> | undefined;

  constructor(redisUrl: string) {
    this.publisher = createClient({ url: redisUrl });
    this.subscriber = createClient({ url: redisUrl });
    this.publisher.on("error", (error) => {
      console.error("Redis commentary publisher error:", error);
    });
    this.subscriber.on("error", (error) => {
      console.error("Redis commentary subscriber error:", error);
    });
  }

  async connect(): Promise<void> {
    if (!this.connection) {
      this.connection = Promise.all([
        this.publisher.connect(),
        this.subscriber.connect()
      ]).then(() => undefined);
    }
    await this.connection;
  }

  async subscribe(
    handler: (event: BallCommentaryEvent) => void
  ): Promise<() => Promise<void>> {
    await this.connect();
    await this.subscriber.subscribe("krikbuzz:commentary", (message) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(message);
      } catch (error) {
        console.error("Ignoring malformed Redis commentary event:", error);
        return;
      }
      if (!isBallCommentaryEvent(parsed)) {
        console.error("Ignoring malformed Redis commentary event.");
        return;
      }
      handler(parsed);
    });
    return async () => {
      await this.subscriber.unsubscribe("krikbuzz:commentary");
    };
  }

  async publish(event: BallCommentaryEvent): Promise<void> {
    await this.connect();
    await this.publisher.publish("krikbuzz:commentary", JSON.stringify(event));
  }

  async close(): Promise<void> {
    await Promise.all([
      this.publisher.isOpen ? this.publisher.quit() : Promise.resolve(),
      this.subscriber.isOpen ? this.subscriber.quit() : Promise.resolve()
    ]);
  }
}
