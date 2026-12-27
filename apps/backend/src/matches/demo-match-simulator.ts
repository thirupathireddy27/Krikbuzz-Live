import { randomUUID } from "node:crypto";
import type { CricketDismissalType } from "./cricket-scoring.service.js";
import type {
  MatchRecord,
  RecordDeliveryCommand,
  RecordDeliveryResult
} from "./match-repository.js";
import type { MatchRepository } from "./match-repository.js";
import type { SimulatorLock } from "./postgres-advisory-lock.js";

const DEMO_MATCH_ID = "demo";
const BOWLERS = ["Ravi Kumar", "Aiden Smith", "Noah Patel", "Leo Morgan"];
const DEFAULT_INTERVAL_MS = 1800;

export type PersistedDeliveryHandler = (
  result: RecordDeliveryResult
) => void | Promise<void>;

export function generateDemoDelivery(
  match: MatchRecord,
  random: () => number = Math.random,
  idempotencyKey: () => string = randomUUID
): RecordDeliveryCommand {
  const innings = match.innings.find(
    (candidate) => candidate.inningsNumber === match.currentInnings
  );
  const striker = innings?.striker ?? "Batter 1";
  const nonStriker = innings?.nonStriker ?? "Batter 2";

  if (
    (innings?.striker ?? null) !== (innings?.nonStriker ?? null) &&
    (!innings?.striker || !innings.nonStriker)
  ) {
    throw new Error("Demo innings has incomplete batter state.");
  }
  if (innings?.striker && innings.striker === innings.nonStriker) {
    throw new Error("Demo innings has duplicate batter state.");
  }

  const overNumber = Math.floor((innings?.legalBalls ?? 0) / 6);
  const bowler =
    BOWLERS[(match.currentInnings + overNumber - 1) % BOWLERS.length] ??
    "Ravi Kumar";
  const key = idempotencyKey();
  const roll = random();
  const command: RecordDeliveryCommand = {
    idempotencyKey: key,
    bowler,
    batterRuns: 0,
    extras: 0,
    extraType: "NONE",
    isWicket: false,
    ...(innings?.striker === null || innings?.striker === undefined
      ? { openingStriker: striker, openingNonStriker: nonStriker }
      : {})
  };

  if (roll < 0.05) {
    command.extraType = "WIDE";
    command.extras = 1 + Math.floor(random() * 3);
    command.batterRuns = 0;
    if (random() < 0.06) {
      addWicket(command, innings, striker, nonStriker, random, "WIDE");
    }
  } else if (roll < 0.08) {
    command.extraType = "NO_BALL";
    command.extras = 1;
    command.batterRuns = Math.floor(random() * 2);
    if (random() < 0.05) {
      addWicket(command, innings, striker, nonStriker, random, "NO_BALL");
    }
  } else if (roll < 0.1) {
    command.extraType = "BYE";
    command.extras = 1 + Math.floor(random() * 2);
    command.batterRuns = 0;
  } else if (roll < 0.12) {
    command.extraType = "LEG_BYE";
    command.extras = 1 + Math.floor(random() * 2);
    command.batterRuns = 0;
  } else if (roll < 0.18) {
    command.extraType = "NONE";
    command.extras = 0;
    command.batterRuns = 0;
    addWicket(command, innings, striker, nonStriker, random, "NONE");
  } else if (roll < 0.48) {
    command.extraType = "NONE";
    command.extras = 0;
    command.batterRuns = 0;
  } else if (roll < 0.76) {
    command.extraType = "NONE";
    command.extras = 0;
    command.batterRuns = 1;
  } else if (roll < 0.88) {
    command.extraType = "NONE";
    command.extras = 0;
    command.batterRuns = 2;
  } else if (roll < 0.96) {
    command.extraType = "NONE";
    command.extras = 0;
    command.batterRuns = 4;
  } else {
    command.extraType = "NONE";
    command.extras = 0;
    command.batterRuns = 6;
  }

  return command;
}

function addWicket(
  command: RecordDeliveryCommand,
  innings: MatchRecord["innings"][number] | undefined,
  striker: string,
  nonStriker: string,
  random: () => number,
  extraType: "NONE" | "WIDE" | "NO_BALL"
): void {
  const dismissal: CricketDismissalType =
    extraType === "WIDE"
      ? command.extras === 1 && random() < 0.5
        ? "STUMPED"
        : "RUN_OUT"
      : extraType === "NO_BALL"
        ? "RUN_OUT"
        : random() < 0.8
          ? "BOWLED"
          : "CAUGHT";
  const dismissedBatter =
    extraType === "NONE" || dismissal !== "RUN_OUT" || random() < 0.5
      ? striker
      : nonStriker;

  command.isWicket = true;
  command.dismissalType = dismissal;
  command.dismissedBatter = dismissedBatter;
  const wickets = innings?.wickets ?? 0;
  if (wickets < 9) {
    command.nextBatter = `Batter ${wickets + 3}`;
  }
}

export interface DemoMatchSimulatorOptions {
  matches: MatchRepository;
  lock: SimulatorLock;
  onPersistedDelivery?: PersistedDeliveryHandler;
  intervalMs?: number;
  random?: () => number;
  idempotencyKey?: () => string;
  onError?: (error: unknown) => void;
}

export class DemoMatchSimulator {
  private readonly intervalMs: number;
  private readonly random: () => number;
  private readonly idempotencyKey: () => string;
  private readonly onError: (error: unknown) => void;
  private running = false;
  private ownsLock = false;
  private startPromise: Promise<boolean> | undefined;
  private loop: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private wakeTimer: (() => void) | undefined;

  constructor(private readonly options: DemoMatchSimulatorOptions) {
    this.intervalMs = options.intervalMs ?? DEFAULT_INTERVAL_MS;
    this.random = options.random ?? Math.random;
    this.idempotencyKey = options.idempotencyKey ?? randomUUID;
    this.onError =
      options.onError ??
      ((error) => {
        console.error("Demo match simulator error:", error);
      });
  }

  async start(matchId = DEMO_MATCH_ID): Promise<boolean> {
    if (matchId !== DEMO_MATCH_ID) {
      return false;
    }
    if (this.running) {
      return true;
    }

    if (!this.startPromise) {
      this.startPromise = this.startWithLock();
    }

    const startPromise = this.startPromise;
    try {
      return await startPromise;
    } finally {
      if (this.startPromise === startPromise) {
        this.startPromise = undefined;
      }
    }
  }

  private async startWithLock(): Promise<boolean> {
    const acquired = await this.options.lock.acquire((error) => {
      this.onError(error);
      void this.stop();
    });

    if (!acquired) {
      return false;
    }

    this.ownsLock = true;
    try {
      await this.options.matches.prepareDemoMatch();
      this.running = true;
      this.loop = this.run();
      return true;
    } catch (error) {
      this.ownsLock = false;
      await this.options.lock.release();
      throw error;
    }
  }

  async stop(): Promise<void> {
    if (this.startPromise) {
      try {
        await this.startPromise;
      } catch {
        // The start caller reports initialization failures; shutdown still releases resources.
      }
    }
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.wakeTimer?.();
    await this.loop;
    this.loop = undefined;
    if (this.ownsLock) {
      this.ownsLock = false;
      await this.options.lock.release();
    }
  }

  private async run(): Promise<void> {
    while (this.running) {
      try {
        await this.processDelivery();
      } catch (error) {
        this.onError(error);
      }

      if (this.running) {
        await this.waitForNextDelivery();
      }
    }
  }

  private async processDelivery(): Promise<void> {
    let match = await this.options.matches.getMatchState(DEMO_MATCH_ID);
    if (!match) {
      throw new Error(`Demo match "${DEMO_MATCH_ID}" does not exist.`);
    }

    if (match.status === "COMPLETED") {
      await this.options.matches.prepareDemoMatch();
      match = await this.options.matches.getMatchState(DEMO_MATCH_ID);
      if (!match) {
        throw new Error(`Demo match "${DEMO_MATCH_ID}" does not exist.`);
      }
    }

    const command = generateDemoDelivery(
      match,
      this.random,
      this.idempotencyKey
    );
    const result = await this.options.matches.recordDelivery(
      DEMO_MATCH_ID,
      command
    );
    await this.options.onPersistedDelivery?.(result);
  }

  private waitForNextDelivery(): Promise<void> {
    return new Promise((resolve) => {
      this.wakeTimer = resolve;
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.wakeTimer = undefined;
        resolve();
      }, this.intervalMs);
    });
  }
}
