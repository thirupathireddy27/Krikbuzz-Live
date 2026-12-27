import type { BallCommentaryPubSub } from "../matches/ball-pubsub.js";
import type { GeminiAiService } from "./gemini-ai.service.js";
import type { BallCommentaryRepository } from "./ball-commentary.repository.js";

export interface BallCommentaryWorkerOptions {
  repository: BallCommentaryRepository;
  ai: Pick<GeminiAiService, "generateBallCommentary">;
  publisher: Pick<BallCommentaryPubSub, "publish">;
  pollIntervalMs?: number;
  leaseDurationMs?: number;
  maxAttempts?: number;
  onError?: (
    error: unknown,
    matchId: string | null,
    seq: number | null
  ) => void;
}

export class BallCommentaryWorker {
  private readonly pollIntervalMs: number;
  private readonly leaseDurationMs: number;
  private readonly maxAttempts: number;
  private readonly onError: NonNullable<BallCommentaryWorkerOptions["onError"]>;
  private running = false;
  private loop: Promise<void> | undefined;
  private wakeTimer: (() => void) | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly options: BallCommentaryWorkerOptions) {
    this.pollIntervalMs = options.pollIntervalMs ?? 500;
    this.leaseDurationMs = options.leaseDurationMs ?? 60_000;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.onError =
      options.onError ??
      ((error, matchId, seq) => {
        console.error("Ball commentary job failed.", {
          matchId,
          seq,
          errorType:
            error instanceof Error ? error.name : "UnknownCommentaryError"
        });
      });
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.loop = this.run();
  }

  async stop(): Promise<void> {
    this.running = false;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = undefined;
    }
    this.wakeTimer?.();
    this.wakeTimer = undefined;
    await this.loop;
    this.loop = undefined;
  }

  private async run(): Promise<void> {
    while (this.running) {
      let processed = false;
      try {
        processed = await this.processNext();
      } catch (error) {
        this.onError(error, null, null);
      }
      if (!processed && this.running) {
        await this.waitForNextJob();
      }
    }
  }

  private async processNext(): Promise<boolean> {
    const job = await this.options.repository.claimNext(
      this.leaseDurationMs,
      this.maxAttempts
    );
    if (!job) {
      return false;
    }

    try {
      const commentary =
        job.generatedCommentary ??
        (await this.options.ai.generateBallCommentary(job.ball));
      if (
        job.generatedCommentary === null &&
        !(await this.options.repository.saveGenerated(
          job.id,
          job.claimToken,
          commentary
        ))
      ) {
        return true;
      }

      await this.options.publisher.publish({
        type: "commentary",
        matchId: job.ball.matchId,
        seq: job.ball.seq,
        commentary
      });
      await this.options.repository.complete(job.id, job.claimToken);
    } catch (error) {
      this.onError(error, job.ball.matchId, job.ball.seq);
      try {
        await this.options.repository.retry(
          job.id,
          job.claimToken,
          new Date(Date.now() + retryDelayMs(job.attempts)),
          job.attempts,
          this.maxAttempts
        );
      } catch (retryError) {
        this.onError(retryError, job.ball.matchId, job.ball.seq);
      }
    }
    return true;
  }

  private waitForNextJob(): Promise<void> {
    return new Promise((resolve) => {
      this.wakeTimer = resolve;
      this.timer = setTimeout(() => {
        this.timer = undefined;
        this.wakeTimer = undefined;
        resolve();
      }, this.pollIntervalMs);
      this.timer.unref();
    });
  }
}

function retryDelayMs(attempts: number): number {
  return Math.min(30_000, 500 * 2 ** Math.max(0, attempts - 1));
}
