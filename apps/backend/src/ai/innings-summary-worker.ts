import type { InningsSummaryGenerator } from "./innings-summary.service.js";
import type { InningsSummaryRepository } from "./innings-summary-repository.js";

export interface InningsSummaryWorkerOptions {
  repository: InningsSummaryRepository;
  generator: InningsSummaryGenerator;
  pollIntervalMs?: number;
  leaseDurationMs?: number;
  maxAttempts?: number;
  onError?: (
    error: unknown,
    matchId: string | null,
    inningsNumber: number | null
  ) => void;
}

export class InningsSummaryWorker {
  private readonly pollIntervalMs: number;
  private readonly leaseDurationMs: number;
  private readonly maxAttempts: number;
  private readonly onError: NonNullable<InningsSummaryWorkerOptions["onError"]>;
  private running = false;
  private loop: Promise<void> | undefined;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private wakeTimer: (() => void) | undefined;

  constructor(private readonly options: InningsSummaryWorkerOptions) {
    this.pollIntervalMs = options.pollIntervalMs ?? 1000;
    this.leaseDurationMs = options.leaseDurationMs ?? 60_000;
    this.maxAttempts = options.maxAttempts ?? 5;
    this.onError =
      options.onError ??
      ((error, matchId, inningsNumber) =>
        console.error("Innings summary job failed.", {
          matchId,
          inningsNumber,
          errorType: error instanceof Error ? error.name : "UnknownSummaryError"
        }));
  }

  start(): void {
    if (!this.running) {
      this.running = true;
      this.loop = this.run();
    }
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
        await this.wait();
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
      const result = await this.options.generator.generate(job.facts);
      await this.options.repository.complete(
        job.id,
        job.claimToken,
        result.summary,
        result.moments,
        job.facts.topBatter,
        job.facts.topBowler,
        job.facts
      );
    } catch (error) {
      this.onError(error, job.matchId, job.inningsNumber);
      await this.options.repository.retry(
        job.id,
        job.claimToken,
        new Date(Date.now() + Math.min(30_000, 500 * 2 ** (job.attempts - 1))),
        job.attempts,
        this.maxAttempts
      );
    }
    return true;
  }

  private wait(): Promise<void> {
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
