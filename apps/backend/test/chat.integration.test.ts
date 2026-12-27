import assert from "node:assert/strict";
import { createServer } from "node:http";
import { beforeEach, describe, it } from "node:test";
import { SignJWT } from "jose";
import request from "supertest";
import WebSocket, { WebSocketServer } from "ws";
import { createApp } from "../src/app.js";
import {
  ChatMessageRejectedError,
  ChatModerationUnavailableError,
  type ChatModerationService
} from "../src/chat/chat-moderation.service.js";
import { GeminiAiService } from "../src/ai/gemini-ai.service.js";
import {
  type ChatBroadcastMessage,
  type ChatEvent,
  type ChatEventHandler,
  type ChatPubSub
} from "../src/chat/chat-pubsub.js";
import {
  type ChatHistoryPage,
  type ChatMessageRecord,
  type ChatRepository
} from "../src/chat/chat-repository.js";
import {
  type ChatRateLimitResult,
  type ChatRateLimiter
} from "../src/chat/chat-rate-limiter.js";
import type {
  AuthenticatedUser,
  UserRepository,
  UserWithPassword
} from "../src/auth/user-repository.js";
import type {
  MatchDetailsRecord,
  MatchRecord,
  MatchRepository,
  RecordDeliveryResult
} from "../src/matches/match-repository.js";
import {
  createBallWebSocketHub,
  type BallWebSocketHub
} from "../src/matches/ball-websocket-hub.js";
import type {
  BallCommentaryEvent,
  BallCommentaryPubSub,
  BallPubSub
} from "../src/matches/ball-pubsub.js";

const jwtSecret = "chat-integration-test-secret-at-least-32-bytes";
const jwtKey = new TextEncoder().encode(jwtSecret);
const users: AuthenticatedUser[] = [
  {
    id: "fan-1",
    name: "Ravi Fan",
    email: "ravi@example.com",
    role: "FAN"
  },
  {
    id: "fan-2",
    name: "Mina Fan",
    email: "mina@example.com",
    role: "FAN"
  },
  {
    id: "admin-1",
    name: "Match Admin",
    email: "admin@example.com",
    role: "ADMIN"
  }
];

class TestMatchRepository implements MatchRepository {
  readonly match: MatchRecord = {
    id: "match-1",
    title: "Test Match",
    status: "LIVE",
    currentInnings: 1,
    inningsLimit: 2,
    maxOvers: 20,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    innings: []
  };

  async prepareDemoMatch(): Promise<void> {}
  async listMatches(): Promise<MatchRecord[]> {
    return [structuredClone(this.match)];
  }
  async getMatchState(id: string): Promise<MatchRecord | null> {
    return id === this.match.id ? structuredClone(this.match) : null;
  }
  async getMatch(id: string): Promise<MatchDetailsRecord | null> {
    const match = await this.getMatchState(id);
    return match ? { ...match, balls: [] } : null;
  }
  async getBalls(matchId: string): Promise<null | []> {
    return matchId === this.match.id ? [] : null;
  }
  async recordDelivery(): Promise<RecordDeliveryResult> {
    throw new Error("Delivery recording is not used in chat tests.");
  }
}

class TestChatRepository implements ChatRepository {
  readonly messages: ChatMessageRecord[] = [];
  private nextId = 1;

  constructor(private readonly testUsers: AuthenticatedUser[]) {}

  async createMessage(
    matchId: string,
    userId: string,
    text: string
  ): Promise<ChatMessageRecord> {
    const user = this.testUsers.find((candidate) => candidate.id === userId);
    assert.ok(user);
    const message = {
      id: `chat-${this.nextId++}`,
      userId,
      userName: user.name,
      matchId,
      text,
      createdAt: new Date()
    };
    this.messages.push(message);
    return structuredClone(message);
  }

  async getHistory(
    matchId: string,
    limit: number,
    before?: string
  ): Promise<ChatHistoryPage | null> {
    if (matchId !== "match-1") {
      return null;
    }
    const matching = this.messages.filter(
      (message) => message.matchId === matchId
    );
    const end = before
      ? matching.findIndex((message) => message.id === before)
      : matching.length;
    if (before && end < 0) {
      return { messages: [], nextCursor: null };
    }
    const page = matching.slice(Math.max(0, end - limit), end);
    return {
      messages: structuredClone(page),
      nextCursor: page.length === limit ? (page[0]?.id ?? null) : null
    };
  }
}

class TestModerationService implements ChatModerationService {
  unavailable = false;
  readonly moderatedTexts: string[] = [];

  async moderate(text: string): Promise<void> {
    this.moderatedTexts.push(text);
    if (this.unavailable) {
      throw new ChatModerationUnavailableError();
    }
    if (text.toLowerCase().includes("abusive")) {
      throw new ChatMessageRejectedError();
    }
  }
}

class TestRateLimiter implements ChatRateLimiter {
  private readonly counts = new Map<string, number>();

  async consume(userId: string): Promise<ChatRateLimitResult> {
    const count = this.counts.get(userId) ?? 0;
    if (count >= 5) {
      return { allowed: false, retryAfterMs: 10000 };
    }
    this.counts.set(userId, count + 1);
    return { allowed: true, retryAfterMs: 0 };
  }
}

class TestChatPubSub implements ChatPubSub {
  readonly events: ChatEvent[] = [];
  private readonly handlers = new Set<ChatEventHandler>();

  async subscribe(handler: ChatEventHandler): Promise<() => Promise<void>> {
    this.handlers.add(handler);
    return async () => {
      this.handlers.delete(handler);
    };
  }

  async publish(event: ChatEvent): Promise<void> {
    this.events.push(structuredClone(event));
    for (const handler of this.handlers) {
      handler(event);
    }
  }
}

class TestBallPubSub implements BallPubSub {
  async subscribe(): Promise<() => Promise<void>> {
    return async () => {};
  }
  async publish(): Promise<void> {}
}

class TestCommentaryPubSub implements BallCommentaryPubSub {
  private handler: ((event: BallCommentaryEvent) => void) | undefined;

  async subscribe(
    handler: (event: BallCommentaryEvent) => void
  ): Promise<() => Promise<void>> {
    this.handler = handler;
    return async () => {
      this.handler = undefined;
    };
  }

  async publish(event: BallCommentaryEvent): Promise<void> {
    this.handler?.(event);
  }
}

class TestUserRepository implements UserRepository {
  async findByEmail(): Promise<UserWithPassword | null> {
    return null;
  }
  async findById(id: string): Promise<AuthenticatedUser | null> {
    return users.find((user) => user.id === id) ?? null;
  }
  async createFan(): Promise<UserWithPassword> {
    throw new Error("User creation is not used in chat tests.");
  }
}

async function createToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(userId)
    .setIssuer("krikbuzz-live")
    .setAudience("krikbuzz-api")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(jwtKey);
}

interface WsTestClient {
  socket: WebSocket;
  events: Array<Record<string, unknown>>;
  waitForEvents(count: number): Promise<void>;
}

async function connectWs(url: string): Promise<WsTestClient> {
  const socket = new WebSocket(`${url}?matchId=match-1&since=0`);
  const events: Array<Record<string, unknown>> = [];
  socket.on("message", (data) => {
    events.push(JSON.parse(data.toString()) as Record<string, unknown>);
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return {
    socket,
    events,
    async waitForEvents(count) {
      if (events.length >= count) {
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const onMessage = () => {
          if (events.length >= count) {
            clearTimeout(timeout);
            socket.off("message", onMessage);
            resolve();
          }
        };
        const timeout = setTimeout(() => {
          socket.off("message", onMessage);
          reject(new Error(`Expected ${count} WebSocket events.`));
        }, 2000);
        socket.on("message", onMessage);
      });
    }
  };
}

async function closeWs(client: WsTestClient): Promise<void> {
  await new Promise<void>((resolve) => {
    client.socket.once("close", () => resolve());
    client.socket.close();
  });
}

describe("fan chat", () => {
  let matches: TestMatchRepository;
  let repository: TestChatRepository;
  let moderation: TestModerationService;
  let publisher: TestChatPubSub;
  let app: ReturnType<typeof createApp>;
  let fanOneToken: string;
  let fanTwoToken: string;
  let adminToken: string;

  beforeEach(async () => {
    matches = new TestMatchRepository();
    repository = new TestChatRepository(users);
    moderation = new TestModerationService();
    publisher = new TestChatPubSub();
    app = createApp({
      users: new TestUserRepository(),
      matches,
      chat: {
        repository,
        moderation,
        rateLimiter: new TestRateLimiter(),
        publisher
      },
      jwtSecret
    });
    fanOneToken = await createToken("fan-1");
    fanTwoToken = await createToken("fan-2");
    adminToken = await createToken("admin-1");
  });

  it("moderates, persists, and returns a normal fan message", async () => {
    const response = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: "  India needs 20 runs!  " });

    assert.equal(response.status, 201);
    assert.equal(response.body.message.text, "India needs 20 runs!");
    assert.equal(response.body.message.userName, "Ravi Fan");
    assert.equal(typeof response.body.message.createdAt, "string");
    assert.equal(repository.messages.length, 1);
    assert.equal(publisher.events.length, 1);
  });

  it("rejects empty, long, and control-character messages", async () => {
    const empty = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: " \t " });
    const long = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: "x".repeat(501) });
    const controls = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: "hello\u0000world" });

    assert.equal(empty.status, 400);
    assert.equal(long.status, 400);
    assert.equal(controls.status, 400);
    assert.equal(moderation.moderatedTexts.length, 0);
  });

  it("requires a fan and blocks abusive content without persistence or broadcast", async () => {
    const anonymous = await request(app)
      .post("/api/matches/match-1/chat")
      .send({ text: "normal" });
    const adminResponse = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ text: "normal" });
    const abusive = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: "an abusive message" });

    assert.equal(anonymous.status, 401);
    assert.equal(adminResponse.status, 403);
    assert.equal(abusive.status, 422);
    assert.equal(repository.messages.length, 0);
    assert.equal(publisher.events.length, 0);
  });

  it("fails closed with a controlled error when AI moderation is unavailable", async () => {
    moderation.unavailable = true;
    const response = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: "please keep this safe" });

    assert.equal(response.status, 503);
    assert.equal(response.body.error.code, "CHAT_SERVICE_UNAVAILABLE");
    assert.equal(repository.messages.length, 0);
    assert.equal(publisher.events.length, 0);
  });

  it("enforces five messages per user while keeping users' limits separate", async () => {
    const firstUserResponses = [];
    for (let index = 0; index < 6; index += 1) {
      firstUserResponses.push(
        await request(app)
          .post("/api/matches/match-1/chat")
          .set("Authorization", `Bearer ${fanOneToken}`)
          .send({ text: `message ${index}` })
      );
    }
    const secondUserResponse = await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanTwoToken}`)
      .send({ text: "different fan" });

    assert.deepEqual(
      firstUserResponses.map((response) => response.status),
      [201, 201, 201, 201, 201, 429]
    );
    assert.equal(firstUserResponses[5]?.headers["retry-after"], "10");
    assert.equal(secondUserResponse.status, 201);
    assert.equal(repository.messages.length, 6);
  });

  it("returns recent chat history with paging cursor", async () => {
    await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: "first" });
    await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanTwoToken}`)
      .send({ text: "second" });
    await request(app)
      .post("/api/matches/match-1/chat")
      .set("Authorization", `Bearer ${fanOneToken}`)
      .send({ text: "third" });

    const response = await request(app).get(
      "/api/matches/match-1/chat?limit=2"
    );
    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.messages.map((message: ChatMessageRecord) => message.text),
      ["second", "third"]
    );
    assert.equal(response.body.nextCursor, "chat-2");
  });

  it("broadcasts moderated, persisted messages to all match clients", async () => {
    const server = createServer();
    const websocketServer = new WebSocketServer({ server, path: "/ws" });
    const hub: BallWebSocketHub = createBallWebSocketHub(
      websocketServer,
      matches,
      new TestBallPubSub(),
      { chatPubSub: publisher, heartbeatIntervalMs: 10_000 }
    );
    await hub.ready;
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const url = `ws://127.0.0.1:${address.port}/ws`;
    const clients = await Promise.all([connectWs(url), connectWs(url)]);
    try {
      const response = await request(app)
        .post("/api/matches/match-1/chat")
        .set("Authorization", `Bearer ${fanOneToken}`)
        .send({ text: "India needs 20 runs!" });
      await Promise.all(clients.map((client) => client.waitForEvents(1)));

      assert.equal(response.status, 201);
      for (const client of clients) {
        const event = client.events[0];
        assert.equal(event?.type, "chat");
        assert.equal(event?.matchId, "match-1");
        const message = event?.message as ChatBroadcastMessage | undefined;
        assert.equal(message?.userName, "Ravi Fan");
        assert.equal(message?.text, "India needs 20 runs!");
        assert.equal(typeof message?.createdAt, "string");
      }
    } finally {
      await Promise.all(clients.map(closeWs));
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("pushes generated commentary to connected clients in the match room", async () => {
    const server = createServer();
    const websocketServer = new WebSocketServer({ server, path: "/ws" });
    const commentaryPubSub = new TestCommentaryPubSub();
    const hub = createBallWebSocketHub(
      websocketServer,
      matches,
      new TestBallPubSub(),
      { commentaryPubSub, heartbeatIntervalMs: 10_000 }
    );
    await hub.ready;
    await new Promise<void>((resolve) =>
      server.listen(0, "127.0.0.1", resolve)
    );
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const client = await connectWs(`ws://127.0.0.1:${address.port}/ws`);
    try {
      await commentaryPubSub.publish({
        type: "commentary",
        matchId: "match-1",
        seq: 12,
        commentary: "A measured single."
      });
      await client.waitForEvents(1);
      assert.deepEqual(client.events[0], {
        type: "commentary",
        matchId: "match-1",
        seq: 12,
        commentary: "A measured single."
      });
    } finally {
      await closeWs(client);
      await hub.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it("fails closed for unavailable or malformed Gemini moderation responses", async () => {
    const unavailable = new GeminiAiService({
      generate: async () => {
        throw new Error("mock provider failure");
      }
    });
    await assert.rejects(
      unavailable.moderate("test"),
      ChatModerationUnavailableError
    );

    const malformedResponse = new GeminiAiService({
      generate: async () => "null"
    });
    await assert.rejects(
      malformedResponse.moderate("test"),
      ChatModerationUnavailableError
    );

    const flaggedResponse = new GeminiAiService({
      generate: async (input) => {
        assert.equal(input.operation, "moderation");
        assert.deepEqual(JSON.parse(input.prompt), { message: "abusive" });
        return '{"allowed":false}';
      }
    });
    await assert.rejects(
      flaggedResponse.moderate("abusive"),
      ChatMessageRejectedError
    );
  });
});
