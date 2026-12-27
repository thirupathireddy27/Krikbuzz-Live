export type GeminiOperation =
  "commentary" | "moderation" | "ask-intent" | "innings-summary";

export interface GeminiGenerateRequest {
  operation: GeminiOperation;
  systemInstruction: string;
  prompt: string;
  responseMimeType?: "application/json" | undefined;
  temperature?: number | undefined;
  maxOutputTokens?: number | undefined;
}

export interface GeminiTextGenerator {
  generate(request: GeminiGenerateRequest): Promise<string>;
}

export class GeminiUnavailableError extends Error {
  constructor() {
    super("The Gemini AI service is temporarily unavailable.");
    this.name = "GeminiUnavailableError";
  }
}

export interface GeminiFailure {
  operation: GeminiOperation;
  attempt: number;
  statusCode?: number | undefined;
}

export class GoogleGeminiClient implements GeminiTextGenerator {
  private unavailableUntil = 0;

  constructor(
    private readonly apiKey: string,
    private readonly model = "gemini-3.5-flash-lite",
    private readonly fetcher: typeof fetch = fetch,
    private readonly timeoutMs = 6000,
    private readonly maxAttempts = 2,
    private readonly retryDelay: (milliseconds: number) => Promise<void> = (
      milliseconds
    ) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
    private readonly onFailure: (failure: GeminiFailure) => void = (failure) =>
      console.error("Gemini request failed.", failure)
  ) {}

  async generate(request: GeminiGenerateRequest): Promise<string> {
    if (!this.apiKey || !this.model) {
      throw new GeminiUnavailableError();
    }
    if (Date.now() < this.unavailableUntil) {
      throw new GeminiUnavailableError();
    }

    const candidates = [this.model];

    for (const candidate of candidates) {
      if (Date.now() < this.unavailableUntil) {
        break;
      }
      for (let attempt = 1; attempt <= this.maxAttempts; attempt += 1) {
        let response: Response;
        try {
          response = await this.fetcher(
            `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(candidate)}:generateContent`,
            {
              method: "POST",
              headers: {
                "content-type": "application/json",
                "x-goog-api-key": this.apiKey
              },
              body: JSON.stringify({
                systemInstruction: {
                  parts: [{ text: request.systemInstruction }]
                },
                contents: [{ role: "user", parts: [{ text: request.prompt }] }],
                generationConfig: {
                  ...(request.responseMimeType
                    ? { responseMimeType: request.responseMimeType }
                    : {}),
                  ...(request.temperature === undefined
                    ? {}
                    : { temperature: request.temperature }),
                  ...(request.maxOutputTokens === undefined
                    ? {}
                    : { maxOutputTokens: request.maxOutputTokens })
                }
              }),
              signal: AbortSignal.timeout(this.timeoutMs)
            }
          );
        } catch {
          this.onFailure({ operation: request.operation, attempt });
          if (attempt < this.maxAttempts) {
            await this.retryDelay(200 * 2 ** (attempt - 1));
            continue;
          }
          break;
        }

        if (!response.ok) {
          this.onFailure({
            operation: request.operation,
            attempt,
            statusCode: response.status
          });
          if (response.status === 404) {
            break;
          }
          if (response.status === 429) {
            const retryAfter = response.headers.get("retry-after");
            const retryAfterSeconds = retryAfter ? Number(retryAfter) : 60;
            const cooldownMs =
              Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0
                ? Math.min(300_000, Math.max(60_000, retryAfterSeconds * 1000))
                : 60_000;
            this.unavailableUntil = Date.now() + cooldownMs;
            break;
          }
          if (response.status === 503) {
            const retryAfter = response.headers.get("retry-after");
            const retryAfterSeconds = retryAfter ? Number(retryAfter) : 60;
            if (attempt < this.maxAttempts) {
              await this.retryDelay(200 * 2 ** (attempt - 1));
              continue;
            }
            const cooldownMs =
              Number.isFinite(retryAfterSeconds) && retryAfterSeconds >= 0
                ? Math.min(300_000, Math.max(60_000, retryAfterSeconds * 1000))
                : 60_000;
            this.unavailableUntil = Date.now() + cooldownMs;
            break;
          }
          if (response.status === 401 || response.status === 403) {
            this.unavailableUntil = Date.now() + 300_000;
            break;
          }
          if (
            attempt < this.maxAttempts &&
            (response.status === 429 || response.status >= 500)
          ) {
            await this.retryDelay(200 * 2 ** (attempt - 1));
            continue;
          }
          break;
        }

        try {
          const result: unknown = await response.json();
          const text = extractText(result);
          if (text) {
            return text;
          }
        } catch {
          // A malformed or empty provider response is treated like a transient failure.
        }

        this.onFailure({
          operation: request.operation,
          attempt,
          statusCode: response.status
        });
        if (attempt < this.maxAttempts) {
          await this.retryDelay(200 * 2 ** (attempt - 1));
          continue;
        }
        break;
      }
    }

    throw new GeminiUnavailableError();
  }
}

function extractText(value: unknown): string | null {
  if (
    typeof value !== "object" ||
    value === null ||
    !("candidates" in value) ||
    !Array.isArray(value.candidates)
  ) {
    return null;
  }

  const candidate: unknown = value.candidates[0];
  if (
    typeof candidate !== "object" ||
    candidate === null ||
    !("content" in candidate) ||
    typeof candidate.content !== "object" ||
    candidate.content === null ||
    !("parts" in candidate.content) ||
    !Array.isArray(candidate.content.parts)
  ) {
    return null;
  }

  const text = candidate.content.parts
    .map((part: unknown) =>
      typeof part === "object" &&
      part !== null &&
      "text" in part &&
      typeof part.text === "string"
        ? part.text
        : ""
    )
    .join("")
    .trim();
  return text || null;
}
