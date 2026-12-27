import "dotenv/config";
import { defineConfig } from "prisma/config";
import { normalizeDatabaseUrl } from "./src/database-config.js";

const databaseUrl = normalizeDatabaseUrl(
  process.env.DATABASE_URL ??
    "postgresql://postgres:postgres@localhost:5432/postgres"
);
const prismaDatabaseUrl = new URL(databaseUrl);

if (
  prismaDatabaseUrl.hostname.endsWith(".supabase.co") ||
  prismaDatabaseUrl.hostname.endsWith(".supabase.com")
) {
  prismaDatabaseUrl.searchParams.set("sslmode", "no-verify");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: {
    path: "prisma/migrations",
    seed: "tsx prisma/seed.ts"
  },
  datasource: {
    url: prismaDatabaseUrl.toString()
  }
});
