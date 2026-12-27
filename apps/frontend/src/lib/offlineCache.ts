import type { MatchDetail } from "../types";

export interface CachedMatchScorecard {
  cachedAt: string;
  match: MatchDetail;
}

export function cacheMatchScorecard(match: MatchDetail): void {
  const entry: CachedMatchScorecard = {
    cachedAt: new Date().toISOString(),
    match
  };
  localStorage.setItem(
    `krikbuzz_cached_match_${match.id}`,
    JSON.stringify(entry)
  );
  localStorage.setItem("krikbuzz_latest_cached_match_id", match.id);
  localStorage.setItem(
    "krikbuzz_latest_cached_scorecard",
    JSON.stringify(entry)
  );
}

export function readCachedMatchScorecard(
  matchId: string
): CachedMatchScorecard | null {
  try {
    const raw =
      localStorage.getItem(`krikbuzz_cached_match_${matchId}`) ??
      (matchId
        ? null
        : localStorage.getItem("krikbuzz_latest_cached_scorecard"));
    return raw ? (JSON.parse(raw) as CachedMatchScorecard) : null;
  } catch {
    return null;
  }
}
