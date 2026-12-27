import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { SignJWT } from "jose";
import { Router, type Response } from "express";
import { z } from "zod";
import {
  createAuthenticate,
  TOKEN_AUDIENCE,
  TOKEN_ISSUER
} from "./auth.middleware.js";
import {
  DuplicateEmailError,
  type AuthenticatedUser,
  type UserRepository,
  type UserWithPassword
} from "./user-repository.js";

const PASSWORD_SALT_ROUNDS = 12;
const dummyPasswordHash = bcrypt.hash(
  randomBytes(32).toString("hex"),
  PASSWORD_SALT_ROUNDS
);

const passwordSchema = z
  .string()
  .min(8, "Password must be at least 8 characters long.")
  .max(72, "Password cannot exceed 72 characters.")
  .refine((password) => Buffer.byteLength(password, "utf8") <= 72, {
    message: "Password cannot exceed 72 UTF-8 bytes."
  })
  .refine((password) => /[A-Za-z]/.test(password) && /\d/.test(password), {
    message: "Password must contain at least one letter and one number."
  });

const signupSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((email) => email.toLowerCase()),
    password: passwordSchema,
    name: z.string().trim().min(1).max(100)
  })
  .strict();

const loginSchema = z
  .object({
    email: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((email) => email.toLowerCase()),
    password: z
      .string()
      .min(1)
      .max(72)
      .refine((password) => Buffer.byteLength(password, "utf8") <= 72)
  })
  .strict();

function publicUser(user: AuthenticatedUser) {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    role: user.role
  };
}

async function createAccessToken(
  user: AuthenticatedUser,
  jwtSecret: string,
  tokenTtlSeconds: number
): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(user.id)
    .setIssuer(TOKEN_ISSUER)
    .setAudience(TOKEN_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(Math.floor(Date.now() / 1000) + tokenTtlSeconds)
    .sign(new TextEncoder().encode(jwtSecret));
}

function validationError(
  response: Response,
  details: Record<string, string[] | undefined>
) {
  response.status(400).json({
    error: {
      code: "VALIDATION_ERROR",
      message: "The request body is invalid.",
      details
    }
  });
}

function authResponse(
  response: Response,
  user: UserWithPassword,
  jwtSecret: string,
  tokenTtlSeconds: number,
  statusCode: number
) {
  return createAccessToken(user, jwtSecret, tokenTtlSeconds).then((token) => {
    response.status(statusCode).json({
      token,
      user: publicUser(user)
    });
  });
}

export function createAuthRouter(
  users: UserRepository,
  jwtSecret: string,
  tokenTtlSeconds: number
): Router {
  const router = Router();

  router.post("/signup", async (request, response, next) => {
    const parsed = signupSchema.safeParse(request.body);

    if (!parsed.success) {
      validationError(response, parsed.error.flatten().fieldErrors);
      return;
    }

    const { email, name, password } = parsed.data;

    try {
      const existing = await users.findByEmail(email);

      if (existing) {
        response.status(409).json({
          error: {
            code: "EMAIL_IN_USE",
            message: "An account with this email already exists."
          }
        });
        return;
      }

      const passwordHash = await bcrypt.hash(password, PASSWORD_SALT_ROUNDS);
      const user = await users.createFan({
        email,
        name,
        passwordHash,
        role: "FAN"
      });
      await authResponse(response, user, jwtSecret, tokenTtlSeconds, 201);
    } catch (error) {
      if (error instanceof DuplicateEmailError) {
        response.status(409).json({
          error: {
            code: "EMAIL_IN_USE",
            message: "An account with this email already exists."
          }
        });
        return;
      }

      next(error);
    }
  });

  router.post("/login", async (request, response, next) => {
    const parsed = loginSchema.safeParse(request.body);

    if (!parsed.success) {
      validationError(response, parsed.error.flatten().fieldErrors);
      return;
    }

    try {
      const { email, password } = parsed.data;
      const user = await users.findByEmail(email);
      const passwordHash = user?.passwordHash ?? (await dummyPasswordHash);
      const passwordMatches = await bcrypt.compare(password, passwordHash);

      if (!user || !passwordMatches) {
        response.status(401).json({
          error: {
            code: "INVALID_CREDENTIALS",
            message: "Email or password is incorrect."
          }
        });
        return;
      }

      await authResponse(response, user, jwtSecret, tokenTtlSeconds, 200);
    } catch (error) {
      next(error);
    }
  });

  router.use(createAuthenticate(users, jwtSecret));

  return router;
}
