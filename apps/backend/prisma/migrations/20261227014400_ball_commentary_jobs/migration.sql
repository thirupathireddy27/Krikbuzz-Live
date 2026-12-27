CREATE TYPE "BallCommentaryJobStatus" AS ENUM (
    'PENDING',
    'PROCESSING',
    'COMPLETED',
    'FAILED'
);

CREATE TABLE "BallCommentaryJob" (
    "id" TEXT NOT NULL,
    "ballId" TEXT NOT NULL,
    "status" "BallCommentaryJobStatus" NOT NULL DEFAULT 'PENDING',
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "nextAttemptAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lockedUntil" TIMESTAMPTZ(3),
    "claimToken" TEXT,
    "generatedCommentary" TEXT,
    "createdAt" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "BallCommentaryJob_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "BallCommentaryJob_ballId_fkey"
        FOREIGN KEY ("ballId") REFERENCES "Ball"("id")
        ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "BallCommentaryJob_ballId_key"
ON "BallCommentaryJob"("ballId");

CREATE INDEX "BallCommentaryJob_status_nextAttemptAt_idx"
ON "BallCommentaryJob"("status", "nextAttemptAt");

CREATE INDEX "BallCommentaryJob_status_lockedUntil_idx"
ON "BallCommentaryJob"("status", "lockedUntil");
