import type { PoolConfig } from "pg";

export function isSupabaseDatabaseUrl(databaseUrl: string): boolean {
  const hostname = new URL(databaseUrl).hostname.toLowerCase();
  return (
    hostname.endsWith(".supabase.co") || hostname.endsWith(".supabase.com")
  );
}

export function normalizeDatabaseUrl(databaseUrl: string): string {
  const url = new URL(databaseUrl);

  if (isSupabaseDatabaseUrl(databaseUrl)) {
    url.searchParams.delete("sslmode");
    url.searchParams.delete("uselibpqcompat");
  }

  return url.toString();
}

export function createPostgresPoolConfig(
  databaseUrl: string,
  overrides: Partial<PoolConfig> = {}
): PoolConfig {
  return {
    connectionString: normalizeDatabaseUrl(databaseUrl),
    ...(isSupabaseDatabaseUrl(databaseUrl)
      ? { ssl: { rejectUnauthorized: false } }
      : {}),
    ...overrides
  };
}
