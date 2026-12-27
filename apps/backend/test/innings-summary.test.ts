import assert from "node:assert/strict";
import { describe, it } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import type {
  AuthenticatedUser,
  UserRepository,
  UserWithPassword
} from "../src/auth/user-repository.js";
import {
  buildVerifiedInningsFacts,
  type InningsSummaryRecord
} from "../src/ai/innings-summary.service.js";
import type {
  ClaimedInningsSummaryJob,
  InningsSummaryRepository
} from "../src/ai/innings-summary-repository.js";
import { GeminiInningsSummaryGenerator } from "../src/ai/gemini-innings-summary.service.js";
import { InningsSummaryWorker } from "../src/ai/innings-summary-worker.js";
import type { BallRecord } from "../src/matches/match-repository.js";

class EmptyUserRepository implements UserRepository {
  async findByEmail(): Promise<UserWithPassword | null> {
    return null;
  }
  async findById(): Promise<AuthenticatedUser | null> {
    return null;
  }
  async createFan(): Promise<UserWithPassword> {
    throw new Error("Not used.");
  }
}

function ball(
  seq: number,
  batterRuns: number,
  isWicket = false,
  dismissal: "CAUGHT" | null = null
): BallRecord {
  return {
    id: `ball-${seq}`,
    matchId: "demo",
    idempotencyKey: `delivery-${seq}`,
    innings: 1,
    seq,
    overNumber: Math.floor((seq - 1) / 6),
    ballNumber: ((seq - 1) % 6) + 1,
    batsman: seq <= 3 ? "Batter One" : "Batter Two",
    bowler: seq <= 4 ? "Bowler One" : "Bowler Two",
    batterRuns,
    extras: 0,
    totalRuns: batterRuns,
    extraType: "NONE",
    isLegal: true,
    isWicket,
    dismissalType: dismissal,
    commentary: null,
    createdAt: new Date(`2026-01-01T00:00:0${seq}.000Z`)
  };
}

const balls = [
  ball(1, 0),
  ball(2, 4),
  ball(3, 1, true, "CAUGHT"),
  ball(4, 6),
  ball(5, 2),
  ball(6, 1)
];

describe("AI innings summaries", () => {
  it("builds top batter, top bowler and exactly three verified moments", () => {
    const facts = buildVerifiedInningsFacts(
      "demo",
      1,
      { totalRuns: 14, wickets: 1, legalBalls: 6 },
      balls
    );

    assert.equal(facts.topBatter?.name, "Batter Two");
    assert.equal(facts.topBatter?.runs, 9);
    assert.equal(facts.topBowler?.name, "Bowler One");
    assert.equal(facts.moments.length, 3);
    assert.ok(facts.allowedMomentTexts.includes(facts.moments[0]!.detail));
  });

  it("uses Gemini only for grounded wording and rejects unverified moments", async () => {
    const facts = buildVerifiedInningsFacts(
      "demo",
      1,
      { totalRuns: 14, wickets: 1, legalBalls: 6 },
      balls
    );
    const permitted = facts.allowedMomentTexts[0]!;
    const generator = new GeminiInningsSummaryGenerator({
      generate: async () =>
        JSON.stringify({
          summary: "The innings closed with verified run and wicket totals.",
          moments: [permitted, "Invented 100-run moment", permitted]
        })
    });

    const result = await generator.generate(facts);
    assert.equal(result.moments.length, 3);
    assert.match(result.summary, /14\/1/u);
    assert.ok(
      result.moments.every((moment) =>
        facts.allowedMomentTexts.includes(moment.detail)
      )
    );
  });

  it("processes an innings summary asynchronously and exposes it through the API", async () => {
    const facts = buildVerifiedInningsFacts(
      "demo",
      1,
      { totalRuns: 14, wickets: 1, legalBalls: 6 },
      balls
    );
    let row: InningsSummaryRecord = {
      matchId: "demo",
      inningsNumber: 1,
      status: "PENDING",
      summary: null,
      moments: [],
      topBatter: null,
      topBowler: null,
      verifiedFacts: facts,
      updatedAt: new Date()
    };
    const repository: InningsSummaryRepository = {
      async get() {
        return structuredClone(row);
      },
      async claimNext(): Promise<ClaimedInningsSummaryJob | null> {
        if (row.status !== "PENDING") return null;
        row.status = "PROCESSING";
        return {
          id: "summary-job",
          claimToken: "claim",
          attempts: 1,
          matchId: "demo",
          inningsNumber: 1,
          facts
        };
      },
      async complete(
        _jobId,
        _claimToken,
        summary,
        moments,
        topBatter,
        topBowler,
        verifiedFacts
      ) {
        row = {
          ...row,
          status: "COMPLETED",
          summary,
          moments,
          topBatter,
          topBowler,
          verifiedFacts
        };
        return true;
      },
      async retry() {}
    };
    const worker = new InningsSummaryWorker({
      repository,
      generator: {
        generate: async (verifiedFacts) => ({
          summary: `Innings 1 closed at ${verifiedFacts.totalRuns}/${verifiedFacts.wickets} in ${verifiedFacts.overs} overs.`,
          moments: verifiedFacts.moments
        })
      },
      pollIntervalMs: 2
    });
    worker.start();
    const deadline = Date.now() + 1000;
    while (row.status !== "COMPLETED" && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 2));
    }
    await worker.stop();
    assert.equal(row.status, "COMPLETED");
    assert.equal(row.moments.length, 3);

    const app = createApp({
      users: new EmptyUserRepository(),
      jwtSecret: "innings-summary-test-secret-at-least-32-bytes",
      inningsSummaries: { repository }
    });
    const response = await request(app).get(
      "/api/matches/demo/innings/1/summary"
    );
    assert.equal(response.status, 200);
    assert.equal(response.body.status, "COMPLETED");
    assert.equal(response.body.moments.length, 3);
  });

  it("returns 404 for an unavailable innings summary", async () => {
    const repository: InningsSummaryRepository = {
      async get() {
        return null;
      },
      async claimNext() {
        return null;
      },
      async complete() {
        return false;
      },
      async retry() {}
    };
    const app = createApp({
      users: new EmptyUserRepository(),
      jwtSecret: "innings-summary-test-secret-at-least-32-bytes",
      inningsSummaries: { repository }
    });
    const response = await request(app).get(
      "/api/matches/demo/innings/2/summary"
    );
    assert.equal(response.status, 404);
  });
});
