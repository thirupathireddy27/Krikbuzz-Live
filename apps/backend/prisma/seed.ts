import "dotenv/config";
import bcrypt from "bcryptjs";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../src/generated/prisma/client.js";
import { createPostgresPoolConfig } from "../src/database-config.js";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL must be set to seed the database.");
}

const adapter = new PrismaPg(createPostgresPoolConfig(databaseUrl));
const prisma = new PrismaClient({ adapter });

async function main() {
  const [fanPasswordHash, adminPasswordHash] = await Promise.all([
    bcrypt.hash("fan-demo-123", 10),
    bcrypt.hash("admin-demo-123", 10)
  ]);

  await prisma.$transaction(async (transaction) => {
    await transaction.user.upsert({
      where: { email: "fan@krikbuzz.local" },
      update: {
        name: "Demo Fan",
        passwordHash: fanPasswordHash,
        role: "FAN"
      },
      create: {
        name: "Demo Fan",
        email: "fan@krikbuzz.local",
        passwordHash: fanPasswordHash,
        role: "FAN"
      }
    });

    await transaction.user.upsert({
      where: { email: "admin@krikbuzz.local" },
      update: {
        name: "Demo Admin",
        passwordHash: adminPasswordHash,
        role: "ADMIN"
      },
      create: {
        name: "Demo Admin",
        email: "admin@krikbuzz.local",
        passwordHash: adminPasswordHash,
        role: "ADMIN"
      }
    });

    const match = await transaction.match.upsert({
      where: { id: "demo" },
      update: {
        title: "Krikbuzz Demo Match",
        status: "LIVE",
        currentInnings: 1
      },
      create: {
        id: "demo",
        title: "Krikbuzz Demo Match",
        status: "LIVE",
        currentInnings: 1
      }
    });

    await transaction.matchInnings.upsert({
      where: {
        matchId_inningsNumber: {
          matchId: match.id,
          inningsNumber: 1
        }
      },
      update: { status: "IN_PROGRESS" },
      create: {
        matchId: match.id,
        inningsNumber: 1,
        status: "IN_PROGRESS"
      }
    });
  });

  console.log("Seeded demo match and local FAN/ADMIN users.");
}

main()
  .catch((error: unknown) => {
    console.error("Database seed failed:", error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
