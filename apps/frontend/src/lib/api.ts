import type {
  AuthResponse,
  AuthUser,
  ChatMessage,
  LeaderboardEntry,
  MatchDetail,
  MatchSummary,
  InningsSummaryResponse
} from "../types";

export function resolveApiBaseUrl(
  frontendProtocol: string,
  frontendHost: string,
  configuredUrl?: string,
  backendDomain?: string
): string {
  const directUrl = configuredUrl?.trim();
  if (directUrl) {
    return directUrl.replace(/\/+$/u, "");
  }

  const configuredDomain = backendDomain?.trim();
  if (configuredDomain) {
    const normalizedDomain = configuredDomain
      .replace(/^https?:\/\//u, "")
      .replace(/\/+$/u, "");
    const protocol = frontendProtocol === "https:" ? "https:" : "http:";
    return `${protocol}//${normalizedDomain}`;
  }

  if (
    frontendProtocol === "http:" &&
    (frontendHost.startsWith("localhost") ||
      frontendHost.startsWith("127.0.0.1"))
  ) {
    return "http://localhost:3000";
  }

  return "";
}

export function getApiBaseUrl(): string {
  const baseUrl = resolveApiBaseUrl(
    window.location.protocol,
    window.location.host,
    import.meta.env.VITE_API_BASE_URL as string | undefined,
    import.meta.env.VITE_BACKEND_DOMAIN as string | undefined
  );
  if (!baseUrl) {
    throw new Error(
      "Frontend backend URL is not configured. Set VITE_API_BASE_URL."
    );
  }
  return baseUrl;
}

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
    readonly retryAfterSeconds?: number
  ) {
    super(message);
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const token = localStorage.getItem("krikbuzz_token");
  const headers = new Headers(init.headers);
  headers.set("Accept", "application/json");
  if (init.body && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }

  const response = await fetch(`${getApiBaseUrl()}/api${path}`, {
    ...init,
    headers
  });
  const body = (await response.json().catch(() => null)) as
    T | { error?: { code?: string; message?: string } } | null;

  if (!response.ok) {
    const errorBody =
      body && typeof body === "object" && "error" in body
        ? body.error
        : undefined;
    const retryAfter = response.headers.get("Retry-After");
    throw new ApiError(
      errorBody?.message ?? "The request could not be completed.",
      response.status,
      errorBody?.code,
      retryAfter ? Number(retryAfter) : undefined
    );
  }

  return body as T;
}

export const api = {
  health: () => request<{ status: "ok" }>("/health"),
  login: (email: string, password: string) =>
    request<AuthResponse>("/auth/login", {
      method: "POST",
      body: JSON.stringify({ email, password })
    }),
  signup: (name: string, email: string, password: string) =>
    request<AuthResponse>("/auth/signup", {
      method: "POST",
      body: JSON.stringify({ name, email, password })
    }),
  matches: () => request<MatchSummary[]>("/matches"),
  match: (id: string) => request<MatchDetail>(`/matches/${id}`),
  balls: (id: string, since = 0) =>
    request<{ balls: MatchDetail["balls"] }>(
      `/matches/${id}/balls?since=${since}`
    ),
  leaderboard: (id: string) =>
    id
      ? request<{ leaderboard: LeaderboardEntry[] }>(
          `/matches/${encodeURIComponent(id)}/leaderboard`
        )
      : Promise.resolve({ leaderboard: [] }),
  chatHistory: (id: string, limit = 50) =>
    request<{ messages: ChatMessage[]; nextCursor: string | null }>(
      `/matches/${id}/chat?limit=${limit}`
    ),
  sendChat: (id: string, text: string) =>
    request<{ message: ChatMessage }>(`/matches/${id}/chat`, {
      method: "POST",
      body: JSON.stringify({ text })
    }),
  predict: (
    id: string,
    innings: number,
    over: number,
    bucket: "0-5" | "6-10" | "11+"
  ) =>
    request<{ prediction: unknown }>(`/matches/${id}/predictions`, {
      method: "POST",
      body: JSON.stringify({ innings, over, bucket })
    }),
  ask: (id: string, question: string) =>
    request<{ answer: string }>(`/matches/${id}/ask`, {
      method: "POST",
      body: JSON.stringify({ question })
    }),
  inningsSummary: (id: string, inningsNumber: number) =>
    request<InningsSummaryResponse>(
      `/matches/${id}/innings/${inningsNumber}/summary`
    ),
  startSimulation: (id: string) =>
    request<{ status: string; matchId: string }>(`/matches/${id}/simulate`, {
      method: "POST"
    })
};

export function saveAuth(token: string, user: AuthUser): void {
  localStorage.setItem("krikbuzz_token", token);
  localStorage.setItem("krikbuzz_user", JSON.stringify(user));
}

export function clearAuth(): void {
  localStorage.removeItem("krikbuzz_token");
  localStorage.removeItem("krikbuzz_user");
}
