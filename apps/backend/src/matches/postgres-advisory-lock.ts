import { Pool, type PoolClient } from "pg";

const DEMO_MATCH_LOCK_KEY = "17548292024531";

export interface SimulatorLock {
  acquire(onLost: (error: Error) => void): Promise<boolean>;
  release(): Promise<void>;
}

export class PostgresAdvisoryLock implements SimulatorLock {
  private client: PoolClient | undefined;

  constructor(private readonly pool: Pool) {}

  async acquire(onLost: (error: Error) => void): Promise<boolean> {
    if (this.client) {
      return true;
    }

    const client = await this.pool.connect();

    try {
      const result = await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock($1::bigint) AS locked",
        [DEMO_MATCH_LOCK_KEY]
      );

      if (!result.rows[0]?.locked) {
        client.release();
        return false;
      }

      this.client = client;
      client.once("error", (error) => {
        if (this.client !== client) {
          return;
        }

        this.client = undefined;
        client.release(true);
        onLost(error);
      });

      return true;
    } catch (error) {
      client.release();
      throw error;
    }
  }

  async release(): Promise<void> {
    const client = this.client;

    if (!client) {
      return;
    }

    this.client = undefined;

    try {
      await client.query("SELECT pg_advisory_unlock($1::bigint)", [
        DEMO_MATCH_LOCK_KEY
      ]);
    } finally {
      client.release();
    }
  }
}
