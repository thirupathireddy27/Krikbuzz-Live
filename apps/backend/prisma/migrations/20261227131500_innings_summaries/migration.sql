CREATE TYPE "InningsSummaryStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'COMPLETED',
    'FAILED'
);

CREATE TABLE "InningsSummary" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "inningsNumber" INTEGER NOT NULL,
    "status" "InningsSummaryStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMPTZ(3),
    "claimToken" TEXT,
    "summary" TEXT,
    "moments" JSONB NOT NULL DEFAULT '[]'::jsonb,
    "topBatter" JSONB,
    "topBowler" JSONB,
    "verifiedFacts" JSONB NOT NULL DEFAULT '{}'::jsonb,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "InningsSummary_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "InningsSummary_matchId_fkey"
        FOREIGN KEY ("matchId") REFERENCES "Match"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "InningsSummary_matchId_inningsNumber_key"
ON "InningsSummary"("matchId", "inningsNumber");

CREATE INDEX "InningsSummary_status_nextAttemptAt_idx"
ON "InningsSummary"("status", "nextAttemptAt");

CREATE INDEX "InningsSummary_status_lockedUntil_idx"
ON "InningsSummary"("status", "lockedUntil");
