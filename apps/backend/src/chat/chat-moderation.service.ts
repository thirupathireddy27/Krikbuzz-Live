export class ChatMessageRejectedError extends Error {
  constructor() {
    super("The message was rejected by chat moderation.");
    this.name = "ChatMessageRejectedError";
  }
}

export class ChatModerationUnavailableError extends Error {
  constructor() {
    super("Chat moderation is temporarily unavailable.");
    this.name = "ChatModerationUnavailableError";
  }
}

export interface ChatModerationService {
  moderate(text: string): Promise<void>;
}
