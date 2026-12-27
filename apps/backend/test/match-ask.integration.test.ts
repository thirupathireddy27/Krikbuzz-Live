import assert from "node:assert/strict";
import { beforeEach, describe, it } from "node:test";
import { SignJWT } from "jose";
import request from "supertest";
import { GeminiAiService } from "../src/ai/gemini-ai.service.js";
import { DataGroundedMatchAskService } from "../src/ai/match-ask.service.js";
import { createApp } from "../src/app.js";
import type {
  AuthenticatedUser,
  UserRepository,
  UserWithPassword
} from "../src/auth/user-repository.js";
import type { ChatRateLimiter } from "../src/chat/chat-rate-limiter.js";
import type {
  BallRecord,
  MatchDetailsRecord,
  MatchRecord,
  MatchRepository,
  RecordDeliveryResult
} from "../src/matches/match-repository.js";

const jwtSecret = "match-ask-integration-secret-at-least-32-bytes";
const jwtKey = new TextEncoder().encode(jwtSecret);
const fan: AuthenticatedUser = {
  id: "fan-ask",
  name: "Match Fan",
  email: "fan@example.com",
  role: "FAN"
};
const admin: AuthenticatedUser = {
  ...fan,
  id: "admin-ask",
  email: "admin@example.com",
  role: "ADMIN"
};

function createBall(
  seq: number,
  batsman: string,
  bowler: string,
  batterRuns: number,
  isWicket = false
): BallRecord {
  return {
    id: `ball-${seq}`,
    matchId: "match-ask",
    idempotencyKey: `key-${seq}`,
    innings: 1,
    seq,
    overNumber: 0,
    ballNumber: seq,
    batsman,
    bowler,
    batterRuns,
    extras: 0,
    totalRuns: batterRuns,
    extraType: "NONE",
    isLegal: true,
    isWicket,
    dismissalType: isWicket ? "CAUGHT" : null,
    commentary: null,
    createdAt: new Date(`2026-01-01T00:00:0${seq}.000Z`)
  };
}

class TestMatchRepository implements MatchRepository {
  match: MatchDetailsRecord = {
    id: "match-ask",
    title: "Test Match",
    status: "LIVE",
    currentInnings: 1,
    inningsLimit: 2,
    maxOvers: 20,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
    innings: [
      {
        id: "innings-1",
        inningsNumber: 1,
        totalRuns: 7,
        wickets: 1,
        legalBalls: 4,
        status: "IN_PROGRESS",
        striker: "Batter A",
        nonStriker: "Batter B"
      }
    ],
    balls: [
      createBall(1, "Batter A", "Bowler Alpha", 4),
      createBall(2, "Batter A", "Bowler Alpha", 1),
      createBall(3, "Batter B", "Bowler Beta", 2),
      createBall(4, "Batter B", "Bowler Beta", 0, true)
    ]
  };

  async prepareDemoMatch(): Promise<void> {}
  async listMatches(): Promise<MatchRecord[]> {
    return [this.match];
  }
  async getMatchState(id: string): Promise<MatchRecord | null> {
    return id === this.match.id ? this.match : null;
  }
  async getMatch(id: string): Promise<MatchDetailsRecord | null> {
    return id === this.match.id ? structuredClone(this.match) : null;
  }
  async getBalls(matchId: string): Promise<BallRecord[] | null> {
    return matchId === this.match.id ? this.match.balls : null;
  }
  async recordDelivery(): Promise<RecordDeliveryResult> {
    throw new Error("Delivery recording is not used in Ask Match tests.");
  }
}

class TestUserRepository implements UserRepository {
  async findByEmail(): Promise<UserWithPassword | null> {
    return null;
  }
  async findById(id: string): Promise<AuthenticatedUser | null> {
    return [fan, admin].find((user) => user.id === id) ?? null;
  }
  async createFan(): Promise<UserWithPassword> {
    throw new Error("User creation is not used in Ask Match tests.");
  }
}

class TestRateLimiter implements ChatRateLimiter {
  allowed = true;
  calls = 0;
  async consume(): Promise<{ allowed: boolean; retryAfterMs: number }> {
    this.calls += 1;
    return { allowed: this.allowed, retryAfterMs: 2000 };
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

describe("Ask Match API", () => {
  let matches: TestMatchRepository;
  let intents: string[];
  let rateLimiter: TestRateLimiter;
  let app: ReturnType<typeof createApp>;
  let fanToken: string;
  let adminToken: string;

  beforeEach(async () => {
    matches = new TestMatchRepository();
    intents = [];
    rateLimiter = new TestRateLimiter();
    const ai = new GeminiAiService({
      generate: async (input) => {
        assert.equal(input.operation, "ask-intent");
        return JSON.stringify({ intent: intents.shift() ?? "UNSUPPORTED" });
      }
    });
    app = createApp({
      users: new TestUserRepository(),
      matches,
      askMatch: {
        service: new DataGroundedMatchAskService(matches, ai),
        rateLimiter
      },
      jwtSecret
    });
    fanToken = await createToken(fan.id);
    adminToken = await createToken(admin.id);
  });

  it("answers supported match questions using only stored match facts", async () => {
    const cases = [
      ["CURRENT_SCORE", "The current score is 7/1 in 0.4 overs."],
      [
        "TOP_SCORER",
        "Batter A is the leading scorer in the current innings with 5 runs."
      ],
      [
        "HIGHEST_INDIVIDUAL_SCORE",
        "Batter A is the leading scorer in the current innings with 5 runs."
      ],
      ["WICKETS", "1 wicket has fallen in the current innings."],
      ["RUN_RATE", "The current run rate is 10.50 runs per over."],
      ["OVERS", "0.4 overs have been completed in the current innings."],
      [
        "TOP_BOWLER",
        "Bowler Beta is the leading bowler with 1 credited wicket and 2 runs conceded."
      ],
      [
        "RECENT_DELIVERIES",
        "Recent deliveries: Bowler Alpha to Batter A: 4 runs; Bowler Alpha to Batter A: 1 run; Bowler Beta to Batter B: 2 runs; Bowler Beta to Batter B: 0 runs, wicket."
      ]
    ] as const;

    for (const [intent, expectedAnswer] of cases) {
      intents.push(intent);
      const response = await request(app)
        .post("/api/matches/match-ask/ask")
        .set("Authorization", `Bearer ${fanToken}`)
        .send({ question: "Please tell me this match fact." });
      assert.equal(response.status, 200);
      assert.deepEqual(response.body, { answer: expectedAnswer });
    }
  });

  it("reports unavailable facts and does not let the model provide answers", async () => {
    matches.match.balls = [];
    intents.push("TOP_SCORER");
    const response = await request(app)
      .post("/api/matches/match-ask/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "Who scored the most?" });

    assert.equal(response.status, 200);
    assert.deepEqual(response.body, {
      answer:
        "Individual scoring data is unavailable because no deliveries have been stored for the current innings."
    });
  });

  it("returns an explicit response for unsupported questions", async () => {
    intents.push("UNSUPPORTED");
    const response = await request(app)
      .post("/api/matches/match-ask/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "What is the weather tomorrow?" });

    assert.equal(response.status, 200);
    assert.match(response.body.answer, /I can answer questions about/u);
  });

  it("requires a fan, validates input, rate-limits, and handles provider failures", async () => {
    const anonymous = await request(app)
      .post("/api/matches/match-ask/ask")
      .send({ question: "score" });
    const adminResponse = await request(app)
      .post("/api/matches/match-ask/ask")
      .set("Authorization", `Bearer ${adminToken}`)
      .send({ question: "score" });
    const invalid = await request(app)
      .post("/api/matches/match-ask/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "" });
    rateLimiter.allowed = false;
    const limited = await request(app)
      .post("/api/matches/match-ask/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "score" });

    assert.equal(anonymous.status, 401);
    assert.equal(adminResponse.status, 403);
    assert.equal(invalid.status, 400);
    assert.equal(limited.status, 429);
    assert.equal(limited.headers["retry-after"], "2");
  });

  it("returns a controlled error when Gemini is unavailable", async () => {
    app = createApp({
      users: new TestUserRepository(),
      matches,
      askMatch: {
        service: new DataGroundedMatchAskService(
          matches,
          new GeminiAiService({
            generate: async () => {
              throw new Error("private provider details");
            }
          })
        ),
        rateLimiter
      },
      jwtSecret
    });
    intents = [];

    const response = await request(app)
      .post("/api/matches/match-ask/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "What is the current score?" });

    assert.equal(response.status, 503);
    assert.deepEqual(response.body, {
      error: {
        code: "ASK_SERVICE_UNAVAILABLE",
        message: "Match question service is temporarily unavailable."
      }
    });
  });

  it("returns 404 for an unknown match without calling Gemini", async () => {
    const response = await request(app)
      .post("/api/matches/unknown/ask")
      .set("Authorization", `Bearer ${fanToken}`)
      .send({ question: "current score?" });
    assert.equal(response.status, 404);
  });
});
