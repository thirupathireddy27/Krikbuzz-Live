import { PrismaClient } from "../generated/prisma/client.js";
import {
  DuplicateEmailError,
  type AuthenticatedUser,
  type NewFanUser,
  type UserRepository,
  type UserWithPassword
} from "./user-repository.js";

function isUniqueConstraintError(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "P2002"
  );
}

export class PrismaUserRepository implements UserRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findByEmail(email: string): Promise<UserWithPassword | null> {
    return this.prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        name: true,
        email: true,
        role: true,
        passwordHash: true
      }
    });
  }

  findById(id: string): Promise<AuthenticatedUser | null> {
    return this.prisma.user.findUnique({
      where: { id },
      select: {
        id: true,
        name: true,
        email: true,
        role: true
      }
    });
  }

  async createFan(input: NewFanUser): Promise<UserWithPassword> {
    try {
      return await this.prisma.user.create({
        data: input,
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          passwordHash: true
        }
      });
    } catch (error) {
      if (isUniqueConstraintError(error)) {
        throw new DuplicateEmailError();
      }

      throw error;
    }
  }
}
