import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { scoreDelivery } from "../src/matches/cricket-scoring.service.js";
import {
  DemoMatchSimulator,
  generateDemoDelivery
} from "../src/matches/demo-match-simulator.js";
import type {
  BallRecord,
  MatchDetailsRecord,
  MatchRecord,
  MatchRepository,
  RecordDeliveryCommand,
  RecordDeliveryResult
} from "../src/matches/match-repository.js";
import type { SimulatorLock } from "../src/matches/postgres-advisory-lock.js";

const now = new Date("2026-01-01T00:00:00.000Z");

function makeMatch(): MatchRecord {
  return {
    id: "demo",
    title: "Demo",
    status: "LIVE",
    currentInnings: 1,
    inningsLimit: 1,
    maxOvers: 1,
    createdAt: now,
    innings: [
      {
        id: "innings-1",
        inningsNumber: 1,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        status: "IN_PROGRESS",
        striker: null,
        nonStriker: null
      }
    ]
  };
}

class SimulatorTestRepository implements MatchRepository {
  match = makeMatch();
  balls: BallRecord[] = [];

  async prepareDemoMatch(): Promise<void> {
    if (this.match.status === "COMPLETED") {
      const inningsNumber = this.match.currentInnings + 1;
      this.match.status = "LIVE";
      this.match.currentInnings = inningsNumber;
      this.match.inningsLimit = inningsNumber + 1;
      this.match.innings.push({
        id: `innings-${inningsNumber}`,
        inningsNumber,
        totalRuns: 0,
        wickets: 0,
        legalBalls: 0,
        status: "IN_PROGRESS",
        striker: null,
        nonStriker: null
      });
    }
  }

  async listMatches(): Promise<MatchRecord[]> {
    return [structuredClone(this.match)];
  }

  async getMatchState(id: string): Promise<MatchRecord | null> {
    return id === "demo" ? structuredClone(this.match) : null;
  }

  async getMatch(id: string): Promise<MatchDetailsRecord | null> {
    return id === "demo"
      ? { ...structuredClone(this.match), balls: structuredClone(this.balls) }
      : null;
  }

  async getBalls(matchId: string, since: number): Promise<BallRecord[] | null> {
    return matchId === "demo"
      ? structuredClone(this.balls.filter((ball) => ball.seq > since))
      : null;
  }

  async recordDelivery(
    matchId: string,
    command: RecordDeliveryCommand
  ): Promise<RecordDeliveryResult> {
    assert.equal(matchId, "demo");
    const innings = this.match.innings.find(
      (entry) => entry.inningsNumber === this.match.currentInnings
    );
    assert.ok(innings);
    const score = scoreDelivery(
      {
        totalRuns: innings.totalRuns,
        wickets: innings.wickets,
        legalBalls: innings.legalBalls,
        striker: innings.striker ?? command.openingStriker ?? null,
        nonStriker: innings.nonStriker ?? command.openingNonStriker ?? null
      },
      command,
      this.match.maxOvers
    );
    const ball: BallRecord = {
      id: `ball-${this.balls.length + 1}`,
      matchId,
      idempotencyKey: command.idempotencyKey,
      innings: this.match.currentInnings,
      seq: this.balls.length + 1,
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
      commentary: command.commentary ?? null,
      createdAt: now
    };

    this.balls.push(ball);
    Object.assign(innings, score.state, {
      status: score.inningsComplete ? "COMPLETED" : "IN_PROGRESS"
    });
    if (score.inningsComplete) {
      this.match.status = "COMPLETED";
    }

    return {
      ball: structuredClone(ball),
      duplicate: false,
      match: structuredClone(this.match)
    };
  }
}

class TestLock implements SimulatorLock {
  acquired = false;
  acquireCount = 0;

  async acquire(): Promise<boolean> {
    this.acquireCount += 1;
    if (this.acquired) {
      return false;
    }
    this.acquired = true;
    return true;
  }

  async release(): Promise<void> {
    this.acquired = false;
  }
}

function fixedRandom(...values: number[]): () => number {
  let index = 0;
  return () => values[index++] ?? 0.5;
}

describe("demo match simulator", () => {
  it("generates each required delivery category", () => {
    const match = makeMatch();
    const cases = [
      { roll: 0.01, type: "WIDE", batterRuns: 0, extras: 2 },
      { roll: 0.06, type: "NO_BALL", batterRuns: 1, extras: 1 },
      { roll: 0.09, type: "BYE", batterRuns: 0, extras: 2 },
      { roll: 0.11, type: "LEG_BYE", batterRuns: 0, extras: 2 },
      { roll: 0.15, type: "NONE", batterRuns: 0, extras: 0, wicket: true },
      { roll: 0.25, type: "NONE", batterRuns: 0, extras: 0 },
      { roll: 0.6, type: "NONE", batterRuns: 1, extras: 0 },
      { roll: 0.8, type: "NONE", batterRuns: 2, extras: 0 },
      { roll: 0.9, type: "NONE", batterRuns: 4, extras: 0 },
      { roll: 0.99, type: "NONE", batterRuns: 6, extras: 0 }
    ] as const;

    for (const [index, expected] of cases.entries()) {
      const command = generateDemoDelivery(
        match,
        fixedRandom(expected.roll, 0.5, 0.5),
        () => `key-${index}`
      );
      assert.equal(command.extraType, expected.type);
      assert.equal(command.batterRuns, expected.batterRuns);
      assert.equal(command.extras, expected.extras);
      assert.equal(command.isWicket, "wicket" in expected);
    }
  });

  it("persists before broadcasting, restarts completed innings, and starts only once", async () => {
    const matches = new SimulatorTestRepository();
    const lock = new TestLock();
    let broadcastCount = 0;
    const simulator = new DemoMatchSimulator({
      matches,
      lock,
      intervalMs: 5,
      random: () => 0.6,
      idempotencyKey: () => `delivery-${matches.balls.length + 1}`,
      onPersistedDelivery: ({ ball }) => {
        assert.ok(matches.balls.some((saved) => saved.id === ball.id));
        broadcastCount += 1;
      }
    });

    const starts = await Promise.all([simulator.start(), simulator.start()]);
    assert.deepEqual(starts, [true, true]);
    const competingSimulator = new DemoMatchSimulator({
      matches,
      lock,
      intervalMs: 5
    });
    assert.equal(await competingSimulator.start(), false);
    await competingSimulator.stop();
    assert.equal(lock.acquired, true);
    const deadline = Date.now() + 1000;
    while (matches.balls.length < 7 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    await simulator.stop();

    assert.equal(lock.acquireCount, 2);
    assert.ok(matches.balls.length >= 7);
    assert.deepEqual(
      matches.balls.map((ball) => ball.seq),
      matches.balls.map((_, index) => index + 1)
    );
    assert.ok(matches.match.currentInnings >= 2);
    assert.equal(broadcastCount, matches.balls.length);
    assert.equal(lock.acquired, false);
  });
});
