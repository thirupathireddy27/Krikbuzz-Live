export const PREDICTION_BUCKETS = ["0-5", "6-10", "11+"] as const;

export type PredictionBucket = (typeof PREDICTION_BUCKETS)[number];

export interface LeaderboardCandidate {
  userId: string;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
}

export interface RankedLeaderboardEntry {
  rank: number;
  name: string;
  totalPoints: number;
  correctPredictions: number;
  totalPredictions: number;
}

export function rankLeaderboard(
  candidates: LeaderboardCandidate[]
): RankedLeaderboardEntry[] {
  return [...candidates]
    .sort(
      (left, right) =>
        right.totalPoints - left.totalPoints ||
        right.correctPredictions - left.correctPredictions ||
        right.totalPredictions - left.totalPredictions ||
        (left.name < right.name ? -1 : left.name > right.name ? 1 : 0) ||
        (left.userId < right.userId ? -1 : left.userId > right.userId ? 1 : 0)
    )
    .map((entry, index) => ({
      rank: index + 1,
      name: entry.name,
      totalPoints: entry.totalPoints,
      correctPredictions: entry.correctPredictions,
      totalPredictions: entry.totalPredictions
    }));
}

export function bucketForRuns(totalRuns: number): PredictionBucket {
  if (!Number.isSafeInteger(totalRuns) || totalRuns < 0) {
    throw new Error("Over runs must be a non-negative integer.");
  }
  if (totalRuns <= 5) {
    return "0-5";
  }
  if (totalRuns <= 10) {
    return "6-10";
  }
  return "11+";
}

export function scorePrediction(
  predictedBucket: string,
  actualRuns: number
): number {
  const predictedIndex = PREDICTION_BUCKETS.findIndex(
    (bucket) => bucket === predictedBucket
  );
  if (predictedIndex < 0) {
    throw new Error("Prediction bucket is invalid.");
  }
  const actualIndex = PREDICTION_BUCKETS.indexOf(bucketForRuns(actualRuns));
  const distance = Math.abs(predictedIndex - actualIndex);
  return distance === 0 ? 10 : distance === 1 ? 3 : 0;
}
