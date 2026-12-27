import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { SignJWT } from "jose";
import request from "supertest";
import { createApp } from "../src/app.js";
import { scoreDelivery } from "../src/matches/cricket-scoring.service.js";
import {
  InningsNotActiveError,
  MatchNotFoundError,
  MatchNotLiveError,
  type BallRecord,
  type MatchDetailsRecord,
  type MatchRecord,
  type MatchRepository,
  type RecordDeliveryCommand,
  type RecordDeliveryResult
} from "../src/matches/match-repository.js";
import type {
  AuthenticatedUser,
  UserRepository,
  UserWithPassword
} from "../src/auth/user-repository.js";

const jwtSecret = "matches-integration-test-secret-long-enough";
const jwtKey = new TextEncoder().encode(jwtSecret);
const admin: AuthenticatedUser = {
  id: "admin-id",
  name: "Admin",
  email: "admin@example.com",
  role: "ADMIN"
};
const fan: AuthenticatedUser = {
  id: "fan-id",
  name: "Fan",
  email: "fan@example.com",
  role: "FAN"
};

function makeBall(
  seq: number,
  overrides: Partial<BallRecord> = {}
): BallRecord {
  return {
    id: `ball-${seq}`,
    matchId: "match-1",
    idempotencyKey: `key-${seq}`,
    innings: 1,
    seq,
    overNumber: 0,
    ballNumber: seq,
    batsman: "A",
    bowler: "Bowler",
    batterRuns: 1,
    extras: 0,
    totalRuns: 1,
    extraType: "NONE",
    isLegal: true,
    isWicket: false,
    dismissalType: null,
    commentary: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    ...overrides
  };
}

class InMemoryMatchRepository implements MatchRepository {
  readonly match: MatchRecord = {
    id: "match-1",
    title: "Test Match",
    status: "LIVE",
    currentInnings: 1,
    inningsLimit: 2,
    maxOvers: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    innings: [
      {
        id: "innings-1",
        inningsNumber: 1,
        totalRuns: 3,
        wickets: 0,
        legalBalls: 1,
        status: "IN_PROGRESS",
        striker: "A",
        nonStriker: "B"
      }
    ]
  };

  readonly balls: BallRecord[] = [
    makeBall(2, { batterRuns: 2, totalRuns: 2 }),
    makeBall(1, {
      batterRuns: 0,
      extras: 1,
      totalRuns: 1,
      extraType: "WIDE",
      isLegal: false
    })
  ];

  async listMatches(): Promise<MatchRecord[]> {
    return [structuredClone(this.match)];
  }

  async prepareDemoMatch(): Promise<void> {}

  async getMatchState(id: string): Promise<MatchRecord | null> {
    return id === this.match.id ? structuredClone(this.match) : null;
  }

  async getMatch(id: string): Promise<MatchDetailsRecord | null> {
    if (id !== this.match.id) {
      return null;
    }

    return {
      ...structuredClone(this.match),
      balls: structuredClone(this.balls).sort(
        (left, right) => left.seq - right.seq
      )
    };
  }

  async getBalls(matchId: string, since: number): Promise<BallRecord[] | null> {
    if (matchId !== this.match.id) {
      return null;
    }

    return structuredClone(this.balls)
      .filter((ball) => ball.seq > since)
      .sort((left, right) => left.seq - right.seq);
  }

  async recordDelivery(
    matchId: string,
    command: RecordDeliveryCommand
  ): Promise<RecordDeliveryResult> {
    if (matchId !== this.match.id) {
      throw new MatchNotFoundError();
    }

    const duplicate = this.balls.find(
      (ball) =>
        ball.matchId === matchId &&
        ball.idempotencyKey === command.idempotencyKey
    );

    if (duplicate) {
      return {
        ball: structuredClone(duplicate),
        duplicate: true,
        match: structuredClone(this.match)
      };
    }

    if (this.match.status !== "LIVE") {
      throw new MatchNotLiveError();
    }

    const innings = this.match.innings.find(
      (entry) => entry.inningsNumber === this.match.currentInnings
    );

    if (!innings || innings.status === "COMPLETED") {
      throw new InningsNotActiveError();
    }

    const striker = innings.striker ?? command.openingStriker ?? null;
    const nonStriker = innings.nonStriker ?? command.openingNonStriker ?? null;

    if (!striker || !nonStriker) {
      throw new InningsNotActiveError();
    }

    const score = scoreDelivery(
      {
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        striker,
        nonStriker
      },
      command,
      this.match.maxOvers
    );
    const seq = Math.max(0, ...this.balls.map((ball) => ball.seq)) + 1;
    const ball = makeBall(seq, {
      idempotencyKey: command.idempotencyKey,
      innings: this.match.currentInnings,
      overNumber: score.overNumber,
      ballNumber: score.ballNumber,
      batsman: score.batsman,
      bowler: command.bowler,
      batterRuns: command.batterRuns,
      extras: command.extras,
      totalRuns: score.totalRuns,
      extraType: command.extraType,
      isLegal: score.isLegal,
      isWicket: score.isWicket,
      dismissalType: score.dismissalType,
      commentary: command.commentary ?? null
    });

    this.balls.push(ball);
    innings.totalRuns = score.state.totalRuns;
    innings.wickets = score.state.wickets;
    innings.legalBalls = score.state.legalBalls;
    innings.striker = score.state.striker;
    innings.nonStriker = score.state.nonStriker;
    innings.status = score.inningsComplete ? "COMPLETED" : "IN_PROGRESS";

    if (score.inningsComplete) {
      const nextInnings = this.match.currentInnings + 1;

      if (nextInnings <= this.match.inningsLimit) {
        this.match.currentInnings = nextInnings;
        this.match.innings.push({
          id: `innings-${nextInnings}`,
          inningsNumber: nextInnings,
          totalRuns: 0,
          wickets: 0,
          legalBalls: 0,
          status: "IN_PROGRESS",
          striker: null,
          nonStriker: null
        });
      } else {
        this.match.status = "COMPLETED";
      }
    }

    return {
      ball: structuredClone(ball),
      duplicate: false,
      match: structuredClone(this.match)
    };
  }
}

class InMemoryUserRepository implements UserRepository {
  async findByEmail(): Promise<UserWithPassword | null> {
    return null;
  }

  async findById(id: string): Promise<AuthenticatedUser | null> {
    return id === admin.id ? admin : id === fan.id ? fan : null;
  }

  async createFan(): Promise<UserWithPassword> {
    throw new Error("User creation is not supported in these match API tests.");
  }
}

describe("match API integration", () => {
  let matches: InMemoryMatchRepository;
  let app: ReturnType<typeof createApp>;
  let adminToken: string;
  let fanToken: string;

  beforeEach(async () => {
    matches = new InMemoryMatchRepository();
    app = createApp({
      users: new InMemoryUserRepository(),
      matches,
      jwtSecret
    });
    adminToken = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(admin.id)
      .setIssuer("krikbuzz-live")
      .setAudience("krikbuzz-api")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(jwtKey);
    fanToken = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject(fan.id)
      .setIssuer("krikbuzz-live")
      .setAudience("krikbuzz-api")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(jwtKey);
  });

  it("lists available matches with the current score", async () => {
    const response = await request(app).get("/api/matches");

    assert.equal(response.status, 200);
    assert.equal(response.body.length, 1);
    assert.equal(response.body[0].id, "match-1");
    assert.equal(response.body[0].currentScore.totalRuns, 3);
  });

  it("returns match details with innings and derived score statistics", async () => {
    const response = await request(app).get("/api/matches/match-1");

    assert.equal(response.status, 200);
    assert.equal(response.body.currentScore.inningsNumber, 1);
    assert.equal(response.body.currentScore.overs, "0.1");
    assert.equal(response.body.currentScore.runRate, 18);
  });

  it("returns only balls after since, in ascending sequence order", async () => {
    const response = await request(app).get(
      "/api/matches/match-1/balls?since=0"
    );

    assert.equal(response.status, 200);
    assert.deepEqual(
      response.body.balls.map((ball: BallRecord) => ball.seq),
      [1, 2]
    );
  });

  it("returns an empty balls array when no later deliveries exist", async () => {
    const response = await request(app).get(
      "/api/matches/match-1/balls?since=2"
    );

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { balls: [] });
  });

  it("persists deliveries with monotonic seq and idempotently rejects duplicates", async () => {
    const publishedSequences: number[] = [];
    app = createApp({
      users: new InMemoryUserRepository(),
      matches,
      ballPublisher: {
        publish: async (event) => {
          assert.ok(matches.balls.some((ball) => ball.id === event.ball.id));
          publishedSequences.push(event.seq);
        }
      },
      jwtSecret
    });
    const input = {
      bowler: "Bowler",
      batterRuns: 0,
      extras: 1,
      extraType: "WIDE",
      isWicket: false
    };
    const first = await request(app)
      .post("/api/matches/match-1/balls")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "delivery-a")
      .send(input);
    const second = await request(app)
      .post("/api/matches/match-1/balls")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "delivery-b")
      .send({
        bowler: "Bowler",
        batterRuns: 0,
        extras: 0,
        extraType: "NONE",
        isWicket: false
      });
    const replay = await request(app)
      .post("/api/matches/match-1/balls")
      .set("Authorization", `Bearer ${adminToken}`)
      .set("Idempotency-Key", "delivery-a")
      .send(input);

    assert.equal(first.status, 201);
    assert.equal(first.body.ball.seq, 3);
    assert.equal(first.body.ball.isLegal, false);
    assert.equal(second.status, 201);
    assert.equal(second.body.ball.seq, 4);
    assert.equal(second.body.ball.isLegal, true);
    assert.equal(second.body.ball.ballNumber, 2);
    assert.equal(replay.status, 200);
    assert.equal(replay.body.duplicate, true);
    assert.equal(matches.balls.length, 4);
    assert.deepEqual(publishedSequences, [3, 4]);
  });

  it("rejects an invalid since value and missing idempotency key", async () => {
    const invalidSince = await request(app).get(
      "/api/matches/match-1/balls?since=-1"
    );
    const missingKey = await request(app)
      .post("/api/matches/match-1/balls")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({});

    assert.equal(invalidSince.status, 400);
    assert.equal(missingKey.status, 400);
  });

  it("allows an admin to start simulation for the demo match only", async () => {
    matches.match.id = "demo";
    let startedMatchId = "";
    app = createApp({
      users: new InMemoryUserRepository(),
      matches,
      simulator: {
        start: async (matchId) => {
          startedMatchId = matchId ?? "";
          return true;
        }
      },
      jwtSecret
    });

    const unauthorized = await request(app).post("/api/matches/demo/simulate");
    const forbidden = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fanToken}`);
    const started = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminToken}`);

    assert.equal(unauthorized.status, 401);
    assert.equal(forbidden.status, 403);
    assert.equal(started.status, 202);
    assert.equal(started.body.status, "running");
    assert.equal(startedMatchId, "demo");
  });
});
