import "dotenv/config";
import { defineConfig, env } from "prisma/config";
import { normalizeDatabaseUrl } from "./src/database-config.js";

const databaseUrl = normalizeDatabaseUrl(env("DATABASE_URL"));
const prismaDatabaseUrl = new URL(databaseUrl);

if (prismaDatabaseUrl.hostname.endsWith(".supabase.co") ||
    prismaDatabaseUrl.hostname.endsWith(".supabase.com")) {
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
