import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  calculateRunRate,
  formatOvers,
  scoreDelivery,
  ScoringError,
  summarizeInnings,
  type CricketDismissalType,
  type DeliveryInput,
  type InningsScoreState
} from "../src/matches/cricket-scoring.service.js";

const start: InningsScoreState = {
  totalRuns: 0,
  wickets: 0,
  legalBalls: 2,
  striker: "A",
  nonStriker: "B"
};

describe("cricket scoring", () => {
  it("scores all extra types and counts legal balls correctly", () => {
    const cases: Array<{
      name: string;
      delivery: DeliveryInput;
      totalRuns: number;
      completedRuns: number;
      bowlerRuns: number;
      isLegal: boolean;
    }> = [
      {
        name: "no extras",
        delivery: {
          batterRuns: 4,
          extras: 0,
          extraType: "NONE",
          isWicket: false
        },
        totalRuns: 4,
        completedRuns: 4,
        bowlerRuns: 4,
        isLegal: true
      },
      {
        name: "wide",
        delivery: {
          batterRuns: 0,
          extras: 3,
          extraType: "WIDE",
          isWicket: false
        },
        totalRuns: 3,
        completedRuns: 2,
        bowlerRuns: 3,
        isLegal: false
      },
      {
        name: "no-ball with batter runs",
        delivery: {
          batterRuns: 2,
          extras: 1,
          extraType: "NO_BALL",
          isWicket: false
        },
        totalRuns: 3,
        completedRuns: 2,
        bowlerRuns: 3,
        isLegal: false
      },
      {
        name: "bye",
        delivery: {
          batterRuns: 0,
          extras: 2,
          extraType: "BYE",
          isWicket: false
        },
        totalRuns: 2,
        completedRuns: 2,
        bowlerRuns: 0,
        isLegal: true
      },
      {
        name: "leg-bye",
        delivery: {
          batterRuns: 0,
          extras: 1,
          extraType: "LEG_BYE",
          isWicket: false
        },
        totalRuns: 1,
        completedRuns: 1,
        bowlerRuns: 0,
        isLegal: true
      },
      {
        name: "penalty",
        delivery: {
          batterRuns: 0,
          extras: 5,
          extraType: "PENALTY",
          isWicket: false
        },
        totalRuns: 5,
        completedRuns: 0,
        bowlerRuns: 0,
        isLegal: true
      }
    ];

    for (const testCase of cases) {
      const score = scoreDelivery(start, testCase.delivery, null);

      assert.equal(score.totalRuns, testCase.totalRuns, testCase.name);
      assert.equal(score.completedRuns, testCase.completedRuns, testCase.name);
      assert.equal(
        score.bowlerRunsConceded,
        testCase.bowlerRuns,
        testCase.name
      );
      assert.equal(score.isLegal, testCase.isLegal, testCase.name);
      assert.equal(
        score.state.legalBalls,
        start.legalBalls + Number(testCase.isLegal),
        testCase.name
      );
    }
  });

  it("does not charge byes and leg-byes to the bowler and charges the no-ball penalty only once", () => {
    const cases: Array<[DeliveryInput, number]> = [
      [
        {
          batterRuns: 0,
          extras: 3,
          extraType: "NO_BALL",
          isWicket: false
        },
        1
      ],
      [
        {
          batterRuns: 0,
          extras: 3,
          extraType: "BYE",
          isWicket: false
        },
        0
      ],
      [
        {
          batterRuns: 0,
          extras: 3,
          extraType: "LEG_BYE",
          isWicket: false
        },
        0
      ]
    ];

    for (const [delivery, bowlerRuns] of cases) {
      assert.equal(
        scoreDelivery(start, delivery, null).bowlerRunsConceded,
        bowlerRuns
      );
    }
  });

  it("rejects inconsistent extras and dismissal data", () => {
    assert.throws(
      () =>
        scoreDelivery(
          start,
          {
            batterRuns: 1,
            extras: 1,
            extraType: "WIDE",
            isWicket: false
          },
          null
        ),
      ScoringError
    );
    assert.throws(
      () =>
        scoreDelivery(
          start,
          {
            batterRuns: 0,
            extras: 0,
            extraType: "NO_BALL",
            isWicket: false
          },
          null
        ),
      ScoringError
    );
    assert.throws(
      () =>
        scoreDelivery(
          start,
          {
            batterRuns: 0,
            extras: 0,
            extraType: "NONE",
            isWicket: true,
            dismissalType: "BOWLED",
            dismissedBatter: "A"
          },
          null
        ),
      ScoringError
    );
    assert.throws(
      () =>
        scoreDelivery(
          start,
          {
            batterRuns: 0,
            extras: 1,
            extraType: "NO_BALL",
            isWicket: true,
            dismissalType: "CAUGHT",
            dismissedBatter: "A"
          },
          null
        ),
      ScoringError
    );
    assert.throws(
      () =>
        scoreDelivery(
          start,
          {
            batterRuns: 0,
            extras: 0,
            extraType: "NONE",
            isWicket: true,
            dismissalType: "RETIRED_HURT",
            dismissedBatter: "A"
          },
          null
        ),
      ScoringError
    );
  });

  it("handles each dismissal type and bowler wicket credit", () => {
    const cases: Array<[CricketDismissalType, string, boolean]> = [
      ["BOWLED", "A", true],
      ["CAUGHT", "A", true],
      ["LBW", "A", true],
      ["RUN_OUT", "B", false],
      ["STUMPED", "A", true],
      ["HIT_WICKET", "A", true],
      ["OBSTRUCTING_FIELD", "B", false],
      ["OTHER", "A", false]
    ];

    for (const [dismissalType, dismissedBatter, bowlerWicket] of cases) {
      const score = scoreDelivery(
        start,
        {
          batterRuns: 0,
          extras: 0,
          extraType: "NONE",
          isWicket: true,
          dismissalType,
          dismissedBatter,
          nextBatter: "C"
        },
        null
      );

      assert.equal(score.state.wickets, 1, dismissalType);
      assert.equal(score.bowlerWicket, bowlerWicket, dismissalType);
      assert.equal(
        score.state.striker === "C" || score.state.nonStriker === "C",
        true,
        dismissalType
      );
    }
  });

  it("allows run-outs on wides and no-balls but not bowled dismissals", () => {
    for (const extraType of ["WIDE", "NO_BALL"] as const) {
      const score = scoreDelivery(
        start,
        {
          batterRuns: 0,
          extras: 1,
          extraType,
          isWicket: true,
          dismissalType: "RUN_OUT",
          dismissedBatter: "A",
          nextBatter: "C"
        },
        null
      );

      assert.equal(score.isLegal, false);
      assert.equal(score.state.wickets, 1);
      assert.equal(score.bowlerWicket, false);
    }

    assert.throws(
      () =>
        scoreDelivery(
          start,
          {
            batterRuns: 0,
            extras: 1,
            extraType: "WIDE",
            isWicket: true,
            dismissalType: "BOWLED",
            dismissedBatter: "A"
          },
          null
        ),
      ScoringError
    );
  });

  it("rotates strike for odd completed runs and at the end of a legal over", () => {
    const oddRun = scoreDelivery(
      start,
      {
        batterRuns: 1,
        extras: 0,
        extraType: "NONE",
        isWicket: false
      },
      null
    );
    assert.equal(oddRun.state.striker, "B");

    const lastBallState = { ...start, legalBalls: 5 };
    const endOfOver = scoreDelivery(
      lastBallState,
      {
        batterRuns: 1,
        extras: 0,
        extraType: "NONE",
        isWicket: false
      },
      null
    );
    assert.equal(endOfOver.state.legalBalls, 6);
    assert.equal(endOfOver.state.striker, "A");
    assert.equal(endOfOver.overNumber, 0);
    assert.equal(endOfOver.ballNumber, 6);
  });

  it("ends innings after ten wickets or the configured number of legal overs", () => {
    const tenthWicket = scoreDelivery(
      { ...start, wickets: 9 },
      {
        batterRuns: 0,
        extras: 0,
        extraType: "NONE",
        isWicket: true,
        dismissalType: "BOWLED",
        dismissedBatter: "A"
      },
      null
    );
    assert.equal(tenthWicket.inningsComplete, true);
    assert.equal(tenthWicket.state.wickets, 10);
    assert.equal(tenthWicket.state.striker, null);

    const wideAtOverLimit = scoreDelivery(
      { ...start, legalBalls: 5 },
      {
        batterRuns: 0,
        extras: 1,
        extraType: "WIDE",
        isWicket: false
      },
      1
    );
    assert.equal(wideAtOverLimit.inningsComplete, false);

    const finalLegalBall = scoreDelivery(
      { ...start, legalBalls: 5 },
      {
        batterRuns: 0,
        extras: 0,
        extraType: "NONE",
        isWicket: false
      },
      1
    );
    assert.equal(finalLegalBall.inningsComplete, true);
  });

  it("formats overs using legal-ball integers and calculates run rates", () => {
    assert.equal(formatOvers(0), "0.0");
    assert.equal(formatOvers(8), "1.2");
    assert.equal(calculateRunRate(12, 8), 9);
    assert.equal(calculateRunRate(10, 0), 0);
  });

  it("summarizes innings and bowler figures from persisted deliveries", () => {
    const summary = summarizeInnings(
      {
        inningsNumber: 1,
        totalRuns: 8,
        wickets: 1,
        legalBalls: 2,
        status: "IN_PROGRESS",
        striker: "A",
        nonStriker: "B"
      },
      [
        {
          innings: 1,
          bowler: "Bowler",
          batterRuns: 2,
          extras: 1,
          extraType: "NO_BALL",
          isLegal: false,
          isWicket: false,
          dismissalType: null
        },
        {
          innings: 1,
          bowler: "Bowler",
          batterRuns: 0,
          extras: 3,
          extraType: "WIDE",
          isLegal: false,
          isWicket: true,
          dismissalType: "STUMPED"
        },
        {
          innings: 1,
          bowler: "Bowler",
          batterRuns: 0,
          extras: 2,
          extraType: "BYE",
          isLegal: true,
          isWicket: false,
          dismissalType: null
        },
        {
          innings: 2,
          bowler: "Other",
          batterRuns: 4,
          extras: 0,
          extraType: "NONE",
          isLegal: true,
          isWicket: false,
          dismissalType: null
        }
      ]
    );

    assert.equal(summary.overs, "0.2");
    assert.equal(summary.runRate, 24);
    assert.equal(summary.bowlers.length, 1);
    assert.deepEqual(summary.bowlers[0], {
      bowler: "Bowler",
      runsConceded: 6,
      wickets: 1,
      legalBalls: 1,
      overs: "0.1",
      economy: 36
    });
  });
});
