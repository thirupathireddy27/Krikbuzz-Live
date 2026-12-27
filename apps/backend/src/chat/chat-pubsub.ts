import { createClient, type RedisClientType } from "redis";
import type { ChatMessageRecord } from "./chat-repository.js";

export interface ChatBroadcastMessage {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  text: string;
  createdAt: string;
}

export interface ChatEvent {
  type: "chat";
  matchId: string;
  message: ChatBroadcastMessage;
}

export function toChatEvent(message: ChatMessageRecord): ChatEvent {
  return {
    type: "chat",
    matchId: message.matchId,
    message: {
      id: message.id,
      userId: message.userId,
      userName: message.userName,
      matchId: message.matchId,
      text: message.text,
      createdAt: message.createdAt.toISOString()
    }
  };
}

export type ChatEventHandler = (event: ChatEvent) => void;

export interface ChatPubSub {
  subscribe(handler: ChatEventHandler): Promise<() => Promise<void>>;
  publish(event: ChatEvent): Promise<void>;
}

function isChatEvent(value: unknown): value is ChatEvent {
  if (typeof value !== "object" || value === null || !("message" in value)) {
    return false;
  }
  const event = value as {
    type?: unknown;
    matchId?: unknown;
    message?: unknown;
  };
  if (
    event.type !== "chat" ||
    typeof event.matchId !== "string" ||
    typeof event.message !== "object" ||
    event.message === null
  ) {
    return false;
  }
  const message = event.message as Record<string, unknown>;
  return (
    message.matchId === event.matchId &&
    typeof message.id === "string" &&
    typeof message.userId === "string" &&
    typeof message.userName === "string" &&
    typeof message.text === "string" &&
    typeof message.createdAt === "string"
  );
}

export class RedisChatPubSub implements ChatPubSub {
  private readonly publisher: RedisClientType;
  private readonly subscriber: RedisClientType;
  private connection: Promise<void> | undefined;

  constructor(redisUrl: string) {
    this.publisher = createClient({ url: redisUrl });
    this.subscriber = createClient({ url: redisUrl });
    this.publisher.on("error", (error) => {
      console.error("Chat Redis publisher error:", error);
    });
    this.subscriber.on("error", (error) => {
      console.error("Chat Redis subscriber error:", error);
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

  async subscribe(handler: ChatEventHandler): Promise<() => Promise<void>> {
    await this.connect();
    await this.subscriber.subscribe("krikbuzz:chat", (message) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(message);
      } catch (error) {
        console.error("Ignoring malformed Redis chat event:", error);
        return;
      }
      if (!isChatEvent(parsed)) {
        console.error("Ignoring malformed Redis chat event.");
        return;
      }
      handler(parsed);
    });
    return async () => {
      await this.subscriber.unsubscribe("krikbuzz:chat");
    };
  }

  async publish(event: ChatEvent): Promise<void> {
    await this.connect();
    await this.publisher.publish("krikbuzz:chat", JSON.stringify(event));
  }

  async close(): Promise<void> {
    await Promise.all([
      this.publisher.isOpen ? this.publisher.quit() : Promise.resolve(),
      this.subscriber.isOpen ? this.subscriber.quit() : Promise.resolve()
    ]);
  }
}
