import { PrismaClient } from "../generated/prisma/client.js";
import {
  ChatHistoryCursorNotFoundError,
  ChatMatchNotFoundError,
  type ChatHistoryPage,
  type ChatMessageRecord,
  type ChatRepository
} from "./chat-repository.js";

export class PrismaChatRepository implements ChatRepository {
  constructor(private readonly prisma: PrismaClient) {}

  async createMessage(
    matchId: string,
    userId: string,
    text: string
  ): Promise<ChatMessageRecord> {
    return this.prisma.$transaction(async (transaction) => {
      const match = await transaction.match.findUnique({
        where: { id: matchId },
        select: { id: true }
      });
      if (!match) {
        throw new ChatMatchNotFoundError();
      }

      const message = await transaction.chatMessage.create({
        data: { matchId, userId, text },
        include: { user: { select: { name: true } } }
      });

      return {
        id: message.id,
        userId: message.userId,
        userName: message.user.name,
        matchId: message.matchId,
        text: message.text,
        createdAt: message.createdAt
      };
    });
  }

  async getHistory(
    matchId: string,
    limit: number,
    before?: string
  ): Promise<ChatHistoryPage | null> {
    return this.prisma.$transaction(async (transaction) => {
      const match = await transaction.match.findUnique({
        where: { id: matchId },
        select: { id: true }
      });
      if (!match) {
        return null;
      }

      if (before) {
        const cursor = await transaction.chatMessage.findFirst({
          where: { id: before, matchId },
          select: { id: true }
        });
        if (!cursor) {
          throw new ChatHistoryCursorNotFoundError();
        }
      }

      const records = await transaction.chatMessage.findMany({
        where: { matchId },
        ...(before ? { cursor: { id: before }, skip: 1 } : {}),
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: limit,
        include: { user: { select: { name: true } } }
      });
      const messages = records.reverse().map((message) => ({
        id: message.id,
        userId: message.userId,
        userName: message.user.name,
        matchId: message.matchId,
        text: message.text,
        createdAt: message.createdAt
      }));

      return {
        messages,
        nextCursor: messages.length === limit ? (messages[0]?.id ?? null) : null
      };
    });
  }
}
