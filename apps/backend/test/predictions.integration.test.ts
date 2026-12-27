import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { SignJWT } from "jose";
import request from "supertest";
import { createApp } from "../src/app.js";
import type {
  AuthenticatedUser,
  UserRepository,
  UserWithPassword
} from "../src/auth/user-repository.js";
import type {
  MatchRepository,
  MatchRecord,
  RecordDeliveryResult
} from "../src/matches/match-repository.js";
import {
  DuplicatePredictionError,
  PredictionMatchNotFoundError,
  PredictionOverStartedError,
  type LeaderboardEntry,
  type PredictionRecord,
  type PredictionRepository,
  type SubmitPredictionInput
} from "../src/matches/prediction-repository.js";
import {
  rankLeaderboard,
  scorePrediction
} from "../src/matches/predictions.service.js";

const jwtSecret = "prediction-integration-test-secret-at-least-32-bytes";
const jwtKey = new TextEncoder().encode(jwtSecret);
const fan: AuthenticatedUser = {
  id: "fan-1",
  name: "Ravi Fan",
  email: "ravi@example.com",
  role: "FAN"
};
const admin: AuthenticatedUser = {
  id: "admin-1",
  name: "Match Admin",
  email: "admin@example.com",
  role: "ADMIN"
};

class TestMatchRepository implements MatchRepository {
  readonly startedOvers = new Set<string>();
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
  async getMatch(id: string) {
    const match = await this.getMatchState(id);
    return match ? { ...match, balls: [] } : null;
  }
  async getBalls(matchId: string) {
    return matchId === this.match.id ? [] : null;
  }
  async recordDelivery(): Promise<RecordDeliveryResult> {
    throw new Error("Delivery recording is not used by prediction tests.");
  }

  startOver(innings: number, over: number): void {
    this.startedOvers.add(`${this.match.id}:${innings}:${over}`);
  }
}

class TestPredictionRepository implements PredictionRepository {
  readonly entries: PredictionRecord[] = [];
  leaderboard: LeaderboardEntry[] = [];
  private submissionQueue: Promise<void> = Promise.resolve();
  private nextId = 1;

  constructor(private readonly matches: TestMatchRepository) {}

  async submitPrediction(
    matchId: string,
    userId: string,
    input: SubmitPredictionInput
  ): Promise<PredictionRecord> {
    let release!: () => void;
    const previousSubmission = this.submissionQueue;
    this.submissionQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await previousSubmission;
    try {
      if (!(await this.matches.getMatchState(matchId))) {
        throw new PredictionMatchNotFoundError();
      }
      const key = `${matchId}:${input.innings}:${input.over}`;
      if (this.matches.startedOvers.has(key)) {
        throw new PredictionOverStartedError();
      }
      if (
        this.entries.some(
          (entry) =>
            entry.userId === userId &&
            entry.matchId === matchId &&
            entry.innings === input.innings &&
            entry.over === input.over
        )
      ) {
        throw new DuplicatePredictionError();
      }
      const entry: PredictionRecord = {
        id: `prediction-${this.nextId++}`,
        userId,
        matchId,
        innings: input.innings,
        over: input.over,
        bucket: input.bucket,
        points: 0,
        actualRuns: null,
        scoredAt: null,
        createdAt: new Date()
      };
      this.entries.push(entry);
      return structuredClone(entry);
    } finally {
      release();
    }
  }

  async getLeaderboard(matchId: string): Promise<LeaderboardEntry[] | null> {
    if (!(await this.matches.getMatchState(matchId))) {
      return null;
    }
    return structuredClone(this.leaderboard);
  }
}

class TestUserRepository implements UserRepository {
  async findByEmail(): Promise<UserWithPassword | null> {
    return null;
  }
  async findById(id: string): Promise<AuthenticatedUser | null> {
    return id === fan.id ? fan : id === admin.id ? admin : null;
  }
  async createFan(): Promise<UserWithPassword> {
    throw new Error("User creation is not used by prediction tests.");
  }
}

async function createToken(user: AuthenticatedUser): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer("krikbuzz-live")
    .setAudience("krikbuzz-api")
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(jwtKey);
}

describe("over prediction API and scoring", () => {
  let matches: TestMatchRepository;
  let predictions: TestPredictionRepository;
  let app: ReturnType<typeof createApp>;
  let fanToken: string;
  let adminToken: string;

  beforeEach(async () => {
    matches = new TestMatchRepository();
    predictions = new TestPredictionRepository(matches);
    app = createApp({
      users: new TestUserRepository(),
      matches,
      predictions,
      jwtSecret
    });
    fanToken = await createToken(fan);
    adminToken = await createToken(admin);
  });

  it("accepts a fan prediction before the requested over begins", async () => {
    const response = await request(app)
      .post("/api/matches/match-1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 5, bucket: "6-10" });

    assert.equal(response.status, 201);
    assert.equal(response.body.prediction.userId, fan.id);
    assert.equal(response.body.prediction.over, 5);
    assert.equal(response.body.prediction.bucket, "6-10");
  });

  it("requires a fan role and rejects invalid buckets", async () => {
    const anonymous = await request(app)
      .post("/api/matches/match-1/predictions")
      .send({ innings: 1, over: 1, bucket: "0-5" });
    const adminResponse = await request(app)
      .post("/api/matches/match-1/predictions")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ innings: 1, over: 1, bucket: "0-5" });
    const invalidBucket = await request(app)
      .post("/api/matches/match-1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 1, bucket: "5-10" });

    assert.equal(anonymous.status, 401);
    assert.equal(adminResponse.status, 403);
    assert.equal(invalidBucket.status, 400);
  });

  it("locks predictions immediately when any first delivery starts an over", async () => {
    matches.startOver(1, 5);
    const response = await request(app)
      .post("/api/matches/match-1/predictions")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ innings: 1, over: 5, bucket: "11+" });

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, "PREDICTION_LOCKED");
  });

  it("prevents duplicate predictions, including concurrent submissions", async () => {
    const responses = await Promise.all(
      Array.from({ length: 8 }, () =>
        request(app)
          .post("/api/matches/match-1/predictions")
          .set("Authorization", `Bearer ${fanToken}`)
          .send({ innings: 1, over: 3, bucket: "0-5" })
      )
    );

    assert.equal(
      responses.filter((response) => response.status === 201).length,
      1
    );
    assert.equal(
      responses.filter((response) => response.status === 409).length,
      7
    );
    assert.equal(predictions.entries.length, 1);
  });

  it("scores exact, adjacent, distant, and boundary buckets", () => {
    assert.equal(scorePrediction("0-5", 0), 10);
    assert.equal(scorePrediction("0-5", 5), 10);
    assert.equal(scorePrediction("6-10", 6), 10);
    assert.equal(scorePrediction("6-10", 10), 10);
    assert.equal(scorePrediction("11+", 11), 10);
    assert.equal(scorePrediction("0-5", 6), 3);
    assert.equal(scorePrediction("6-10", 5), 3);
    assert.equal(scorePrediction("6-10", 11), 3);
    assert.equal(scorePrediction("11+", 5), 0);
    assert.equal(scorePrediction("0-5", 11), 0);
  });

  it("ranks equal scores by correct count, total count, name, then user ID", () => {
    const ranked = rankLeaderboard([
      {
        userId: "user-b",
        name: "Same",
        totalPoints: 10,
        correctPredictions: 1,
        totalPredictions: 2
      },
      {
        userId: "user-a",
        name: "Same",
        totalPoints: 10,
        correctPredictions: 1,
        totalPredictions: 2
      },
      {
        userId: "user-c",
        name: "Another",
        totalPoints: 10,
        correctPredictions: 1,
        totalPredictions: 3
      },
      {
        userId: "user-d",
        name: "Top",
        totalPoints: 20,
        correctPredictions: 1,
        totalPredictions: 1
      }
    ]);

    assert.deepEqual(
      ranked.map(({ rank, name }) => [rank, name]),
      [
        [1, "Top"],
        [2, "Another"],
        [3, "Same"],
        [4, "Same"]
      ]
    );
  });

  it("returns a deterministic leaderboard and 404 for an unknown match", async () => {
    predictions.leaderboard = [
      {
        rank: 1,
        name: "A Fan",
        totalPoints: 20,
        correctPredictions: 2,
        totalPredictions: 3
      },
      {
        rank: 2,
        name: "B Fan",
        totalPoints: 20,
        correctPredictions: 1,
        totalPredictions: 4
      }
    ];
    const leaderboard = await request(app).get(
      "/api/matches/match-1/leaderboard"
    );
    const notFound = await request(app).get("/api/matches/missing/leaderboard");

    assert.equal(leaderboard.status, 200);
    assert.deepEqual(leaderboard.body.leaderboard, predictions.leaderboard);
    assert.equal(notFound.status, 404);
  });
});
