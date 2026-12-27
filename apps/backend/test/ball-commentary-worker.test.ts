import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type {
  BallCommentaryEvent,
  BallCommentaryPubSub
} from "../src/matches/ball-pubsub.js";
import { DemoMatchSimulator } from "../src/matches/demo-match-simulator.js";
import type {
  BallRecord,
  MatchDetailsRecord,
  MatchRecord,
  MatchRepository,
  RecordDeliveryResult
} from "../src/matches/match-repository.js";
import type {
  BallCommentaryRepository,
  ClaimedBallCommentaryJob
} from "../src/ai/ball-commentary.repository.js";
import { BallCommentaryWorker } from "../src/ai/ball-commentary-worker.js";

interface MemoryJob extends ClaimedBallCommentaryJob {
  status: "PENDING" | "PROCESSING" | "COMPLETED" | "FAILED";
  nextAttemptAt: number;
}

class MemoryCommentaryRepository implements BallCommentaryRepository {
  readonly jobs: MemoryJob[] = [];
  readonly operations: string[] = [];
  private nextJobId = 1;
  private nextToken = 1;

  enqueue(ball: BallRecord): void {
    if (this.jobs.some((job) => job.ball.id === ball.id)) {
      return;
    }
    this.jobs.push({
      id: `job-${this.nextJobId++}`,
      claimToken: "",
      attempts: 0,
      ball: structuredClone(ball),
      generatedCommentary: null,
      status: "PENDING",
      nextAttemptAt: Date.now()
    });
  }

  async claimNext(
    _leaseDurationMs: number,
    maxAttempts: number
  ): Promise<ClaimedBallCommentaryJob | null> {
    const job = this.jobs.find(
      (candidate) =>
        candidate.status === "PENDING" &&
        candidate.attempts < maxAttempts &&
        candidate.nextAttemptAt <= Date.now()
    );
    if (!job) {
      return null;
    }
    job.status = "PROCESSING";
    job.attempts += 1;
    job.claimToken = `token-${this.nextToken++}`;
    return structuredClone({
      id: job.id,
      claimToken: job.claimToken,
      attempts: job.attempts,
      ball: job.ball,
      generatedCommentary: job.generatedCommentary
    });
  }

  async saveGenerated(
    jobId: string,
    claimToken: string,
    commentary: string
  ): Promise<boolean> {
    const job = this.findClaim(jobId, claimToken);
    if (!job) {
      return false;
    }
    job.generatedCommentary = commentary;
    job.ball.commentary = commentary;
    this.operations.push("save");
    return true;
  }

  async complete(jobId: string, claimToken: string): Promise<boolean> {
    const job = this.findClaim(jobId, claimToken);
    if (!job) {
      return false;
    }
    job.status = "COMPLETED";
    this.operations.push("complete");
    return true;
  }

  async retry(
    jobId: string,
    claimToken: string,
    nextAttemptAt: Date,
    attempts: number,
    maxAttempts: number
  ): Promise<void> {
    const job = this.findClaim(jobId, claimToken);
    if (!job) {
      return;
    }
    job.status = attempts >= maxAttempts ? "FAILED" : "PENDING";
    job.nextAttemptAt = nextAttemptAt.getTime();
  }

  private findClaim(jobId: string, claimToken: string): MemoryJob | undefined {
    return this.jobs.find(
      (job) =>
        job.id === jobId &&
        job.status === "PROCESSING" &&
        job.claimToken === claimToken
    );
  }
}

class MemoryCommentaryPublisher implements BallCommentaryPubSub {
  readonly events: BallCommentaryEvent[] = [];
  constructor(private readonly operations: string[] = []) {}

  async subscribe(): Promise<() => Promise<void>> {
    return async () => {};
  }

  async publish(event: BallCommentaryEvent): Promise<void> {
    this.operations.push("publish");
    this.events.push(structuredClone(event));
  }
}

function createBall(seq: number): BallRecord {
  return {
    id: `ball-${seq}`,
    matchId: "demo",
    idempotencyKey: `key-${seq}`,
    innings: 1,
    seq,
    overNumber: 0,
    ballNumber: seq,
    batsman: "Batter One",
    bowler: "Bowler One",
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
}

async function waitFor(
  predicate: () => boolean,
  timeoutMs = 1000
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate() && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  assert.ok(predicate(), "Timed out waiting for expected commentary work.");
}

class MemoryMatchRepository implements MatchRepository {
  readonly deliveries: BallRecord[] = [];
  readonly match: MatchRecord = {
    id: "demo",
    title: "Demo",
    status: "LIVE",
    currentInnings: 1,
    inningsLimit: 2,
    maxOvers: 20,
    createdAt: new Date(),
    innings: [
      {
        id: "innings-1",
        inningsNumber: 1,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        status: "IN_PROGRESS",
        striker: "Batter One",
        nonStriker: "Batter Two"
      }
    ]
  };

  async prepareDemoMatch(): Promise<void> {}
  async listMatches(): Promise<MatchRecord[]> {
    return [structuredClone(this.match)];
  }
  async getMatchState(id: string): Promise<MatchRecord | null> {
    return id === "demo" ? structuredClone(this.match) : null;
  }
  async getMatch(id: string): Promise<MatchDetailsRecord | null> {
    const match = await this.getMatchState(id);
    return match ? { ...match, balls: structuredClone(this.deliveries) } : null;
  }
  async getBalls(matchId: string): Promise<BallRecord[] | null> {
    return matchId === "demo" ? structuredClone(this.deliveries) : null;
  }
  async recordDelivery(): Promise<RecordDeliveryResult> {
    const ball = createBall(this.deliveries.length + 1);
    this.deliveries.push(ball);
    this.match.innings[0]!.totalRuns += ball.totalRuns;
    this.match.innings[0]!.legalBalls += Number(ball.isLegal);
    return {
      ball,
      duplicate: false,
      match: structuredClone(this.match)
    };
  }
}

describe("ball commentary worker", () => {
  it("persists generated commentary before publishing it and deduplicates jobs", async () => {
    const repository = new MemoryCommentaryRepository();
    const publisher = new MemoryCommentaryPublisher(repository.operations);
    const ball = createBall(1);
    repository.enqueue(ball);
    repository.enqueue(ball);
    const worker = new BallCommentaryWorker({
      repository,
      ai: {
        generateBallCommentary: async () =>
          "Bowler One to Batter One: 1 batter run."
      },
      publisher,
      pollIntervalMs: 2
    });

    worker.start();
    try {
      await waitFor(() => repository.jobs[0]?.status === "COMPLETED");
      assert.equal(repository.jobs.length, 1);
      assert.equal(
        repository.jobs[0]?.ball.commentary,
        "Bowler One to Batter One: 1 batter run."
      );
      assert.deepEqual(repository.operations, ["save", "publish", "complete"]);
      assert.deepEqual(publisher.events, [
        {
          type: "commentary",
          matchId: "demo",
          seq: 1,
          commentary: "Bowler One to Batter One: 1 batter run."
        }
      ]);
    } finally {
      await worker.stop();
    }
  });

  it("retries a transient commentary failure and completes the same unique job", async () => {
    const repository = new MemoryCommentaryRepository();
    const publisher = new MemoryCommentaryPublisher();
    repository.enqueue(createBall(1));
    let attempts = 0;
    const worker = new BallCommentaryWorker({
      repository,
      ai: {
        generateBallCommentary: async () => {
          attempts += 1;
          if (attempts === 1) {
            throw new Error("transient provider failure");
          }
          return "Bowler One to Batter One: 1 batter run.";
        }
      },
      publisher,
      pollIntervalMs: 2,
      maxAttempts: 2,
      onError: () => {}
    });

    worker.start();
    try {
      await waitFor(() => repository.jobs[0]?.status === "COMPLETED", 2000);
      assert.equal(repository.jobs.length, 1);
      assert.equal(repository.jobs[0]?.attempts, 2);
      assert.equal(attempts, 2);
      assert.equal(publisher.events.length, 1);
    } finally {
      await worker.stop();
    }
  });

  it("retries provider failures without delaying or stopping live score updates", async () => {
    const queue = new MemoryCommentaryRepository();
    const liveBalls: BallRecord[] = [];
    let commentaryFailures = 0;
    const publisher = new MemoryCommentaryPublisher();
    const worker = new BallCommentaryWorker({
      repository: queue,
      ai: {
        generateBallCommentary: async () => {
          commentaryFailures += 1;
          throw new Error(
            "provider details must not be required by live scoring"
          );
        }
      },
      publisher,
      pollIntervalMs: 2,
      maxAttempts: 1,
      onError: () => {}
    });
    const matches = new MemoryMatchRepository();
    const simulator = new DemoMatchSimulator({
      matches,
      lock: {
        acquire: async () => true,
        release: async () => {}
      },
      intervalMs: 5,
      random: () => 0.5,
      idempotencyKey: (() => {
        let key = 0;
        return () => `delivery-${++key}`;
      })(),
      onPersistedDelivery: async ({ ball }) => {
        liveBalls.push(ball);
        queue.enqueue(ball);
      }
    });

    worker.start();
    await simulator.start();
    try {
      await waitFor(() => liveBalls.length >= 2 && commentaryFailures >= 1);
      assert.ok(matches.match.innings[0]!.totalRuns > 0);
      assert.ok(liveBalls.length >= 2);
      assert.equal(queue.jobs[0]?.status, "FAILED");
    } finally {
      await simulator.stop();
      await worker.stop();
    }
  });
});
