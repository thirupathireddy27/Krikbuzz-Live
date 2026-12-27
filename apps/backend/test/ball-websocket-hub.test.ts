import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { after, describe, it } from "node:test";
import WebSocket, { WebSocketServer } from "ws";
import {
  createBallWebSocketHub,
  type BallWebSocketHub
} from "../src/matches/ball-websocket-hub.js";
import type {
  BallEvent,
  BallEventHandler,
  BallPubSub
} from "../src/matches/ball-pubsub.js";
import type {
  BallRecord,
  MatchDetailsRecord,
  MatchRecord,
  MatchRepository,
  RecordDeliveryResult
} from "../src/matches/match-repository.js";

const createdFixtures: Fixture[] = [];

interface Fixture {
  server: Server;
  hub: BallWebSocketHub;
  url: string;
}

class SharedPubSub implements BallPubSub {
  private readonly handlers = new Map<string, Set<BallEventHandler>>();

  async subscribe(
    matchId: string,
    handler: BallEventHandler
  ): Promise<() => Promise<void>> {
    const handlers = this.handlers.get(matchId) ?? new Set<BallEventHandler>();
    handlers.add(handler);
    this.handlers.set(matchId, handlers);
    return async () => {
      handlers.delete(handler);
      if (handlers.size === 0) {
        this.handlers.delete(matchId);
      }
    };
  }

  async publish(event: BallEvent): Promise<void> {
    for (const handler of this.handlers.get(event.ball.matchId) ?? []) {
      handler(event);
    }
  }
}

class MemoryMatchRepository implements MatchRepository {
  readonly balls: BallRecord[] = [];
  beforeReplay: (() => Promise<void>) | undefined;
  private replayCalls = 0;

  async prepareDemoMatch(): Promise<void> {}

  async listMatches(): Promise<MatchRecord[]> {
    return [this.match("demo"), this.match("other")];
  }

  async getMatchState(id: string): Promise<MatchRecord | null> {
    return id === "demo" || id === "other" ? this.match(id) : null;
  }

  async getMatch(id: string): Promise<MatchDetailsRecord | null> {
    const match = await this.getMatchState(id);
    return match ? { ...match, balls: this.ballsFor(id, 0) } : null;
  }

  async getBalls(matchId: string, since: number): Promise<BallRecord[] | null> {
    if (matchId !== "demo" && matchId !== "other") {
      return null;
    }
    this.replayCalls += 1;
    if (this.replayCalls === 1 && this.beforeReplay) {
      const beforeReplay = this.beforeReplay;
      this.beforeReplay = undefined;
      await beforeReplay();
    }
    return this.ballsFor(matchId, since);
  }

  async recordDelivery(matchId: string): Promise<RecordDeliveryResult> {
    throw new Error(`Not implemented for ${matchId}.`);
  }

  persist(matchId: string, seq: number): BallRecord {
    const ball: BallRecord = {
      id: `${matchId}-${seq}`,
      matchId,
      idempotencyKey: null,
      innings: 1,
      seq,
      overNumber: 0,
      ballNumber: seq,
      batsman: "Batter",
      bowler: "Bowler",
      batterRuns: 1,
      extras: 0,
      totalRuns: 1,
      extraType: "NONE",
      isLegal: true,
      isWicket: false,
      dismissalType: null,
      commentary: null,
      createdAt: new Date()
    };
    this.balls.push(ball);
    return ball;
  }

  private ballsFor(matchId: string, since: number): BallRecord[] {
    return this.balls
      .filter((ball) => ball.matchId === matchId && ball.seq > since)
      .sort((left, right) => left.seq - right.seq);
  }

  private match(id: string): MatchRecord {
    return {
      id,
      title: id,
      status: "LIVE",
      currentInnings: 1,
      inningsLimit: 2,
      maxOvers: 20,
      createdAt: new Date(),
      innings: []
    };
  }
}

interface TestClient {
  socket: WebSocket;
  messages: Array<Record<string, unknown>>;
  waitForMessages(count: number, timeoutMs?: number): Promise<void>;
}

async function openFixture(
  repository: MemoryMatchRepository,
  pubsub: BallPubSub
): Promise<Fixture> {
  const server = createServer();
  const webSocketServer = new WebSocketServer({ server, path: "/ws" });
  const hub = createBallWebSocketHub(webSocketServer, repository, pubsub, {
    reconciliationIntervalMs: 100,
    heartbeatIntervalMs: 10_000
  });
  await hub.ready;
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const fixture = {
    server,
    hub,
    url: `ws://127.0.0.1:${address.port}/ws`
  };
  createdFixtures.push(fixture);
  return fixture;
}

async function connectClient(
  url: string,
  matchId = "demo",
  since = 0
): Promise<TestClient> {
  const socket = new WebSocket(
    `${url}?matchId=${encodeURIComponent(matchId)}&since=${since}`
  );
  const messages: Array<Record<string, unknown>> = [];
  socket.on("message", (data) => {
    try {
      messages.push(JSON.parse(data.toString()) as Record<string, unknown>);
    } catch {
      messages.push({ type: "unparseable" });
    }
  });
  await new Promise<void>((resolve, reject) => {
    socket.once("open", resolve);
    socket.once("error", reject);
  });
  return {
    socket,
    messages,
    async waitForMessages(count, timeoutMs = 2000) {
      if (messages.length >= count) {
        return;
      }
      await new Promise<void>((resolve, reject) => {
        const onMessage = () => {
          if (messages.length >= count) {
            clearTimeout(timeout);
            socket.off("message", onMessage);
            resolve();
          }
        };
        const timeout = setTimeout(() => {
          socket.off("message", onMessage);
          reject(
            new Error(
              `Expected ${count} messages, received ${messages.length}.`
            )
          );
        }, timeoutMs);
        socket.on("message", onMessage);
      });
    }
  };
}

async function closeClient(client: TestClient): Promise<void> {
  if (client.socket.readyState === WebSocket.CLOSED) {
    return;
  }
  await new Promise<void>((resolve) => {
    client.socket.once("close", () => resolve());
    client.socket.close();
  });
}

async function publishBall(
  repository: MemoryMatchRepository,
  pubsub: BallPubSub,
  seq: number,
  matchId = "demo"
): Promise<void> {
  const ball = repository.persist(matchId, seq);
  await pubsub.publish({ type: "ball", seq, ball });
}

after(async () => {
  await Promise.all(
    createdFixtures.map(async ({ hub, server }) => {
      await hub.close();
      await new Promise<void>((resolve) => {
        if (!server.listening) {
          resolve();
          return;
        }
        server.close(() => resolve());
      });
    })
  );
});

describe("ball WebSocket hub", () => {
  it("replays stored balls after connection in strictly increasing order", async () => {
    const repository = new MemoryMatchRepository();
    const pubsub = new SharedPubSub();
    repository.persist("demo", 1);
    repository.persist("demo", 2);
    const fixture = await openFixture(repository, pubsub);
    const client = await connectClient(fixture.url);

    await client.waitForMessages(2);
    assert.deepEqual(
      client.messages.map((message) => message.seq),
      [1, 2]
    );
    assert.equal(client.messages[0]?.type, "ball");
    assert.equal((client.messages[0]?.ball as BallRecord | undefined)?.seq, 1);
    await closeClient(client);
  });

  it("replays balls missed while a client was disconnected", async () => {
    const repository = new MemoryMatchRepository();
    const pubsub = new SharedPubSub();
    const fixture = await openFixture(repository, pubsub);
    const first = await connectClient(fixture.url);
    await publishBall(repository, pubsub, 1);
    await first.waitForMessages(1);
    await closeClient(first);
    await publishBall(repository, pubsub, 2);

    const reconnected = await connectClient(fixture.url, "demo", 1);
    await reconnected.waitForMessages(1);
    assert.deepEqual(
      reconnected.messages.map((message) => message.seq),
      [2]
    );
    await closeClient(reconnected);
  });

  it("delivers live balls to 50 concurrent clients within one second", async () => {
    const repository = new MemoryMatchRepository();
    const pubsub = new SharedPubSub();
    const fixture = await openFixture(repository, pubsub);
    const clients = await Promise.all(
      Array.from({ length: 50 }, () => connectClient(fixture.url))
    );
    const startedAt = performance.now();
    await publishBall(repository, pubsub, 1);
    await Promise.all(clients.map((client) => client.waitForMessages(1, 1000)));
    const latencyMs = performance.now() - startedAt;

    assert.ok(latencyMs < 1000, `Broadcast took ${latencyMs}ms.`);
    assert.ok(clients.every((client) => client.messages[0]?.seq === 1));
    await Promise.all(clients.map(closeClient));
  });

  it("fans 50 distributed clients across two backend instances without duplicates or gaps", async () => {
    const repository = new MemoryMatchRepository();
    const pubsub = new SharedPubSub();
    const firstInstance = await openFixture(repository, pubsub);
    const secondInstance = await openFixture(repository, pubsub);
    const firstClients = await Promise.all(
      Array.from({ length: 25 }, () => connectClient(firstInstance.url))
    );
    const secondClients = await Promise.all(
      Array.from({ length: 25 }, () => connectClient(secondInstance.url))
    );
    const startedAt = performance.now();

    for (let seq = 1; seq <= 5; seq += 1) {
      await publishBall(repository, pubsub, seq);
    }

    const allClients = [...firstClients, ...secondClients];
    await Promise.all(
      allClients.map((client) => client.waitForMessages(5, 1000))
    );
    const latencyMs = performance.now() - startedAt;

    assert.ok(latencyMs < 1000, `Two-instance broadcast took ${latencyMs}ms.`);
    for (const client of allClients) {
      const ballEvents = client.messages.filter(
        (message) => message.type === "ball"
      );
      assert.deepEqual(
        ballEvents.map((message) => message.seq),
        [1, 2, 3, 4, 5]
      );
      assert.equal(new Set(ballEvents.map((message) => message.seq)).size, 5);
    }

    await Promise.all(allClients.map(closeClient));
  });

  it("buffers transition events and removes duplicate replay/live copies", async () => {
    const repository = new MemoryMatchRepository();
    const pubsub = new SharedPubSub();
    let releaseReplay!: () => void;
    let replayEntered!: () => void;
    const replayGate = new Promise<void>((resolve) => {
      releaseReplay = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      replayEntered = resolve;
    });
    repository.beforeReplay = async () => {
      replayEntered();
      await replayGate;
    };
    const fixture = await openFixture(repository, pubsub);
    const client = await connectClient(fixture.url);
    await entered;
    await publishBall(repository, pubsub, 1);
    await publishBall(repository, pubsub, 2);
    releaseReplay();

    await client.waitForMessages(2);
    assert.deepEqual(
      client.messages.map((message) => message.seq),
      [1, 2]
    );
    await closeClient(client);
  });

  it("fills sequence gaps and ignores duplicate or out-of-order Pub/Sub events", async () => {
    const repository = new MemoryMatchRepository();
    const pubsub = new SharedPubSub();
    const fixture = await openFixture(repository, pubsub);
    const client = await connectClient(fixture.url);
    await publishBall(repository, pubsub, 1);
    await client.waitForMessages(1);
    repository.persist("demo", 2);
    await publishBall(repository, pubsub, 3);
    await client.waitForMessages(3);
    await pubsub.publish({
      type: "ball",
      seq: 2,
      ball: repository.balls.find((ball) => ball.seq === 1)!
    });
    await pubsub.publish({
      type: "ball",
      seq: 3,
      ball: repository.balls.find((ball) => ball.seq === 3)!
    });
    await new Promise((resolve) => setTimeout(resolve, 30));

    assert.deepEqual(
      client.messages.map((message) => message.seq),
      [1, 2, 3]
    );
    await closeClient(client);
  });

  it("isolates match rooms and broadcasts between backend instances", async () => {
    const repository = new MemoryMatchRepository();
    const pubsub = new SharedPubSub();
    const firstInstance = await openFixture(repository, pubsub);
    const secondInstance = await openFixture(repository, pubsub);
    const demoClient = await connectClient(firstInstance.url, "demo");
    const otherClient = await connectClient(secondInstance.url, "other");

    await publishBall(repository, pubsub, 1, "demo");
    await demoClient.waitForMessages(1);
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.deepEqual(
      demoClient.messages.map((message) => message.seq),
      [1]
    );
    assert.equal(otherClient.messages.length, 0);
    await closeClient(demoClient);
    await closeClient(otherClient);
  });

  it("rejects malformed client messages and cleans up disconnected clients", async () => {
    const repository = new MemoryMatchRepository();
    const fixture = await openFixture(repository, new SharedPubSub());
    const client = await connectClient(fixture.url);
    assert.equal(fixture.hub.getClientCount("demo"), 1);
    const closed = new Promise<void>((resolve) => {
      client.socket.once("close", () => resolve());
    });
    client.socket.send("{");
    await client.waitForMessages(1);
    assert.equal(client.messages[0]?.code, "MALFORMED_MESSAGE");
    await closed;
    assert.equal(fixture.hub.getClientCount("demo"), 0);
  });

  it("rejects invalid subscriptions", async () => {
    const fixture = await openFixture(
      new MemoryMatchRepository(),
      new SharedPubSub()
    );
    const socket = new WebSocket(`${fixture.url}?matchId=demo&since=-1`);
    const message = await new Promise<Record<string, unknown>>(
      (resolve, reject) => {
        socket.on("message", (data) => {
          resolve(JSON.parse(data.toString()) as Record<string, unknown>);
        });
        socket.on("error", reject);
      }
    );
    assert.equal(message.code, "INVALID_SUBSCRIPTION");
    await new Promise<void>((resolve) => socket.once("close", () => resolve()));
  });
});
