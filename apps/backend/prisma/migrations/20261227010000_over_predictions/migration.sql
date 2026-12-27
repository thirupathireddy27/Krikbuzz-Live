ALTER TABLE "Prediction"
ADD COLUMN "actualRuns" INTEGER,
ADD COLUMN "scoredAt" TIMESTAMPTZ(3);

ALTER TABLE "Prediction"
ADD CONSTRAINT "Prediction_bucket_allowed_check"
CHECK ("bucket" IN ('0-5', '6-10', '11+')),
ADD CONSTRAINT "Prediction_actualRuns_nonnegative_check"
CHECK ("actualRuns" IS NULL OR "actualRuns" >= 0);
