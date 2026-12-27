export const EXTRA_TYPES = [
  "NONE",
  "WIDE",
  "NO_BALL",
  "BYE",
  "LEG_BYE",
  "PENALTY"
] as const;

export const DISMISSAL_TYPES = [
  "BOWLED",
  "CAUGHT",
  "LBW",
  "RUN_OUT",
  "STUMPED",
  "HIT_WICKET",
  "RETIRED_HURT",
  "OBSTRUCTING_FIELD",
  "OTHER"
] as const;

export type CricketExtraType = (typeof EXTRA_TYPES)[number];
export type CricketDismissalType = (typeof DISMISSAL_TYPES)[number];

export interface DeliveryInput {
  batterRuns: number;
  extras: number;
  extraType: CricketExtraType;
  isWicket: boolean;
  dismissalType?: CricketDismissalType | undefined;
  dismissedBatter?: string | undefined;
  nextBatter?: string | undefined;
}

export interface InningsScoreState {
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  striker: string | null;
  nonStriker: string | null;
}

export interface ScoredDelivery {
  batsman: string;
  overNumber: number;
  ballNumber: number;
  totalRuns: number;
  isLegal: boolean;
  isWicket: boolean;
  dismissalType: CricketDismissalType | null;
  completedRuns: number;
  bowlerRunsConceded: number;
  bowlerWicket: boolean;
  inningsComplete: boolean;
  state: InningsScoreState;
}

export class ScoringError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ScoringError";
  }
}

const bowlerCreditedDismissals = new Set<CricketDismissalType>([
  "BOWLED",
  "CAUGHT",
  "LBW",
  "STUMPED",
  "HIT_WICKET"
]);

const strikerOnlyDismissals = new Set<CricketDismissalType>([
  "BOWLED",
  "CAUGHT",
  "LBW",
  "STUMPED",
  "HIT_WICKET"
]);

function assertNonNegativeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new ScoringError(`${label} must be a non-negative integer.`);
  }
}

function getCompletedRuns(input: DeliveryInput): number {
  switch (input.extraType) {
    case "WIDE":
    case "NO_BALL":
      return input.batterRuns + input.extras - 1;
    case "BYE":
    case "LEG_BYE":
      return input.extras;
    case "PENALTY":
      return 0;
    case "NONE":
      return input.batterRuns;
  }
}

function validateExtras(input: DeliveryInput): void {
  assertNonNegativeInteger(input.batterRuns, "batterRuns");
  assertNonNegativeInteger(input.extras, "extras");

  switch (input.extraType) {
    case "NONE":
      if (input.extras !== 0) {
        throw new ScoringError("NONE deliveries cannot have extras.");
      }
      break;
    case "WIDE":
      if (input.batterRuns !== 0 || input.extras < 1) {
        throw new ScoringError(
          "WIDE deliveries require zero batter runs and at least one extra."
        );
      }
      break;
    case "NO_BALL":
      if (input.extras < 1) {
        throw new ScoringError(
          "NO_BALL deliveries require at least one extra for the penalty run."
        );
      }
      break;
    case "BYE":
    case "LEG_BYE":
      if (input.batterRuns !== 0 || input.extras < 1) {
        throw new ScoringError(
          `${input.extraType} deliveries require zero batter runs and at least one extra.`
        );
      }
      break;
    case "PENALTY":
      if (input.batterRuns !== 0 || input.extras < 1) {
        throw new ScoringError(
          "PENALTY deliveries require zero batter runs and at least one extra."
        );
      }
      break;
  }
}

function validateWicket(
  state: InningsScoreState,
  input: DeliveryInput
): CricketDismissalType | null {
  if (!input.isWicket) {
    if (input.dismissalType || input.dismissedBatter || input.nextBatter) {
      throw new ScoringError(
        "Wicket details are only valid when isWicket is true."
      );
    }

    return null;
  }

  const dismissal = input.dismissalType;

  if (!dismissal || dismissal === "RETIRED_HURT") {
    throw new ScoringError("A wicket requires a valid dismissalType.");
  }

  if (!input.dismissedBatter) {
    throw new ScoringError("A wicket requires the dismissedBatter.");
  }

  if (
    input.dismissedBatter !== state.striker &&
    input.dismissedBatter !== state.nonStriker
  ) {
    throw new ScoringError(
      "dismissedBatter must be the striker or non-striker."
    );
  }

  if (
    strikerOnlyDismissals.has(dismissal) &&
    input.dismissedBatter !== state.striker
  ) {
    throw new ScoringError(`${dismissal} can only dismiss the striker.`);
  }

  if (strikerOnlyDismissals.has(dismissal) && getCompletedRuns(input) !== 0) {
    throw new ScoringError(
      `${dismissal} cannot be recorded with completed runs.`
    );
  }

  if (
    input.extraType === "NO_BALL" &&
    !["RUN_OUT", "OBSTRUCTING_FIELD"].includes(dismissal)
  ) {
    throw new ScoringError(`${dismissal} is not allowed from a no-ball.`);
  }

  if (
    input.extraType === "WIDE" &&
    !["RUN_OUT", "STUMPED", "HIT_WICKET", "OBSTRUCTING_FIELD"].includes(
      dismissal
    )
  ) {
    throw new ScoringError(`${dismissal} is not allowed from a wide.`);
  }

  return dismissal;
}

export function scoreDelivery(
  state: InningsScoreState,
  input: DeliveryInput,
  maxOvers: number | null
): ScoredDelivery {
  const initialStriker = state.striker;
  const initialNonStriker = state.nonStriker;

  if (
    !initialStriker ||
    !initialNonStriker ||
    initialStriker === initialNonStriker
  ) {
    throw new ScoringError(
      "The innings must have two distinct batters before scoring."
    );
  }

  assertNonNegativeInteger(state.totalRuns, "innings totalRuns");
  assertNonNegativeInteger(state.wickets, "innings wickets");
  assertNonNegativeInteger(state.legalBalls, "innings legalBalls");
  validateExtras(input);

  if (maxOvers !== null && (!Number.isSafeInteger(maxOvers) || maxOvers < 1)) {
    throw new ScoringError("maxOvers must be a positive integer or null.");
  }

  const dismissalType = validateWicket(state, input);
  const totalRuns = input.batterRuns + input.extras;
  const isLegal = input.extraType !== "WIDE" && input.extraType !== "NO_BALL";
  const completedRuns = getCompletedRuns(input);
  const legalBalls = state.legalBalls + Number(isLegal);
  const wickets = state.wickets + Number(input.isWicket);
  let striker: string | null = initialStriker;
  let nonStriker: string | null = initialNonStriker;

  if (completedRuns % 2 === 1) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const inningsComplete =
    wickets >= 10 || (maxOvers !== null && legalBalls >= maxOvers * 6);

  if (input.isWicket && input.dismissedBatter) {
    const dismissedAtStriker = striker === input.dismissedBatter;

    if (inningsComplete) {
      if (dismissedAtStriker) {
        striker = null;
      } else {
        nonStriker = null;
      }
    } else {
      const nextBatter = input.nextBatter?.trim();

      if (!nextBatter || nextBatter === striker || nextBatter === nonStriker) {
        throw new ScoringError(
          "A new nextBatter is required for a non-final wicket."
        );
      }

      if (dismissedAtStriker) {
        striker = nextBatter;
      } else {
        nonStriker = nextBatter;
      }
    }
  }

  if (isLegal && legalBalls % 6 === 0) {
    [striker, nonStriker] = [nonStriker, striker];
  }

  const bowlerRunsConceded =
    input.batterRuns +
    (input.extraType === "WIDE"
      ? input.extras
      : input.extraType === "NO_BALL"
        ? 1
        : 0);

  return {
    batsman: initialStriker,
    overNumber: Math.floor(state.legalBalls / 6),
    ballNumber: (state.legalBalls % 6) + 1,
    totalRuns,
    isLegal,
    isWicket: input.isWicket,
    dismissalType,
    completedRuns,
    bowlerRunsConceded,
    bowlerWicket:
      dismissalType !== null && bowlerCreditedDismissals.has(dismissalType),
    inningsComplete,
    state: {
      totalRuns: state.totalRuns + totalRuns,
      wickets,
      legalBalls,
      striker,
      nonStriker
    }
  };
}

export function formatOvers(legalBalls: number): string {
  assertNonNegativeInteger(legalBalls, "legalBalls");
  return `${Math.floor(legalBalls / 6)}.${legalBalls % 6}`;
}

export function calculateRunRate(
  totalRuns: number,
  legalBalls: number
): number {
  assertNonNegativeInteger(totalRuns, "totalRuns");
  assertNonNegativeInteger(legalBalls, "legalBalls");

  if (legalBalls === 0) {
    return 0;
  }

  return Math.round((totalRuns * 600) / legalBalls) / 100;
}

export interface InningsSummaryInput {
  inningsNumber: number;
  totalRuns: number;
  wickets: number;
  legalBalls: number;
  status: string;
  striker: string | null;
  nonStriker: string | null;
}

export interface BowlerSummary {
  bowler: string;
  runsConceded: number;
  wickets: number;
  legalBalls: number;
  overs: string;
  economy: number;
}

export interface InningsSummary extends InningsSummaryInput {
  overs: string;
  runRate: number;
  bowlers: BowlerSummary[];
}

export interface BallForSummary {
  innings: number;
  bowler: string;
  batterRuns: number;
  extras: number;
  extraType: CricketExtraType;
  isLegal: boolean;
  isWicket: boolean;
  dismissalType: CricketDismissalType | null;
}

export function summarizeInnings(
  innings: InningsSummaryInput,
  balls: BallForSummary[]
): InningsSummary {
  const bowlers = new Map<string, Omit<BowlerSummary, "overs" | "economy">>();

  for (const ball of balls) {
    if (ball.innings !== innings.inningsNumber) {
      continue;
    }

    const stats = bowlers.get(ball.bowler) ?? {
      bowler: ball.bowler,
      runsConceded: 0,
      wickets: 0,
      legalBalls: 0
    };

    stats.runsConceded +=
      ball.batterRuns +
      (ball.extraType === "WIDE"
        ? ball.extras
        : ball.extraType === "NO_BALL"
          ? 1
          : 0);
    stats.wickets += Number(
      ball.isWicket &&
        ball.dismissalType !== null &&
        bowlerCreditedDismissals.has(ball.dismissalType)
    );
    stats.legalBalls += Number(ball.isLegal);
    bowlers.set(ball.bowler, stats);
  }

  return {
    ...innings,
    overs: formatOvers(innings.legalBalls),
    runRate: calculateRunRate(innings.totalRuns, innings.legalBalls),
    bowlers: [...bowlers.values()]
      .sort((left, right) => left.bowler.localeCompare(right.bowler))
      .map((bowler) => ({
        ...bowler,
        overs: formatOvers(bowler.legalBalls),
        economy: calculateRunRate(bowler.runsConceded, bowler.legalBalls)
      }))
  };
}
