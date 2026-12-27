export interface ChatMessageRecord {
  id: string;
  userId: string;
  userName: string;
  matchId: string;
  text: string;
  createdAt: Date;
}

export interface ChatHistoryPage {
  messages: ChatMessageRecord[];
  nextCursor: string | null;
}

export class ChatMatchNotFoundError extends Error {
  constructor() {
    super("Match not found.");
    this.name = "ChatMatchNotFoundError";
  }
}

export class ChatHistoryCursorNotFoundError extends Error {
  constructor() {
    super("The chat history cursor is invalid.");
    this.name = "ChatHistoryCursorNotFoundError";
  }
}

export interface ChatRepository {
  createMessage(
    matchId: string,
    userId: string,
    text: string
  ): Promise<ChatMessageRecord>;
  getHistory(
    matchId: string,
    limit: number,
    before?: string
  ): Promise<ChatHistoryPage | null>;
}
