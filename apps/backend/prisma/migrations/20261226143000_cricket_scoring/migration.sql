ALTER TABLE "Match"
ADD COLUMN "inningsLimit" INTEGER NOT NULL DEFAULT 2,
ADD COLUMN "maxOvers" INTEGER;

ALTER TABLE "Match"
ADD CONSTRAINT "Match_inningsLimit_positive_check"
CHECK ("inningsLimit" > 0),
ADD CONSTRAINT "Match_maxOvers_positive_check"
CHECK ("maxOvers" IS NULL OR "maxOvers" > 0);

ALTER TABLE "Ball"
ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "Ball_matchId_idempotencyKey_key"
ON "Ball"("matchId", "idempotencyKey");

ALTER TABLE "MatchInnings"
ADD COLUMN "striker" TEXT,
ADD COLUMN "nonStriker" TEXT;
