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
import { resolveWebSocketUrl } from "../hooks/useMatchSocket";
import { resolveApiBaseUrl } from "../lib/api";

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

  it("renders login fields with names and dark autofill-safe styling", () => {
    window.history.pushState({}, "", "/login");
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

    expect(screen.getByRole("textbox", { name: "Email" })).toBeInTheDocument();
    expect(document.querySelector('input[name="email"]')).toHaveAttribute(
      "autocomplete",
      "email"
    );
    expect(document.querySelector('input[name="password"]')).toHaveAttribute(
      "autocomplete",
      "current-password"
    );
  });

  it("derives the Railway backend WebSocket host when the frontend host is configured", () => {
    expect(
      resolveWebSocketUrl(
        "krikbuzz-frontend-production.up.railway.app",
        "https:"
      )
    ).toBe("wss://krikbuzz-backend-production.up.railway.app/ws");
  });

  it("uses an explicit backend WebSocket URL in production", () => {
    expect(
      resolveWebSocketUrl(
        "app.example.com",
        "https:",
        "wss://api.example.com/ws",
        "ignored.example.com"
      )
    ).toBe("wss://api.example.com/ws");
  });

  it("uses the local backend port outside production", () => {
    expect(resolveWebSocketUrl("localhost:5173", "http:")).toBe(
      "ws://localhost:3000/ws"
    );
  });

  it("derives the Railway backend API origin", () => {
    expect(
      resolveApiBaseUrl("https:", "krikbuzz-frontend-production.up.railway.app")
    ).toBe("https://krikbuzz-backend-production.up.railway.app");
  });
});
