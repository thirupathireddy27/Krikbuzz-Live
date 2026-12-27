import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { App } from "../App";
import {
  cacheMatchScorecard,
  readCachedMatchScorecard
} from "../lib/offlineCache";
import type { MatchDetail } from "../types";
import { normalizeMatchDetail } from "../pages/MatchCentrePage";

afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("Krikbuzz frontend", () => {
  it("renders the live matches page and navigation", () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(JSON.stringify([]), {
            status: 200,
            headers: { "Content-Type": "application/json" }
          })
      )
    );
    window.history.pushState({}, "", "/");

    render(
      <QueryClientProvider
        client={
          new QueryClient({
            defaultOptions: { queries: { retry: false } }
          })
        }
      >
        <App />
      </QueryClientProvider>
    );

    expect(
      screen.getByRole("heading", { name: "Live matches" })
    ).toBeInTheDocument();
    expect(screen.getByLabelText("Primary navigation")).toBeInTheDocument();
  });

  it("stores and restores a cached scorecard locally", () => {
    const match: MatchDetail = {
      id: "demo",
      title: "Demo Match",
      status: "LIVE",
      currentInnings: 1,
      inningsLimit: 2,
      maxOvers: 20,
      createdAt: "2026-01-01T00:00:00.000Z",
      innings: [],
      currentScore: null,
      balls: []
    };

    cacheMatchScorecard(match);
    const restored = readCachedMatchScorecard("demo");

    expect(restored?.match.id).toBe("demo");
    expect(restored?.match.status).toBe("LIVE");
    expect(restored?.cachedAt).toBeTypeOf("string");
  });

  it("normalizes incomplete match payloads without crashing array rendering", () => {
    const normalized = normalizeMatchDetail({
      id: "demo",
      title: "Demo",
      status: "LIVE",
      currentInnings: 1,
      inningsLimit: 2,
      maxOvers: 20,
      createdAt: "2026-01-01T00:00:00.000Z"
    });

    expect(normalized?.balls).toEqual([]);
    expect(normalized?.innings).toEqual([]);
    expect(normalized?.currentScore).toBeNull();
  });
});
