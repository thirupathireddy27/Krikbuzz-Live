import { errors, jwtVerify } from "jose";
import type { RequestHandler, Response } from "express";
import type {
  AuthenticatedUser,
  UserRepository,
  UserRole
} from "./user-repository.js";

const TOKEN_ISSUER = "krikbuzz-live";
const TOKEN_AUDIENCE = "krikbuzz-api";

function sendUnauthorized(response: Response, code: string, message: string) {
  response.status(401).json({ error: { code, message } });
}

export function createAuthenticate(
  users: UserRepository,
  jwtSecret: string
): RequestHandler {
  const key = new TextEncoder().encode(jwtSecret);

  return async (request, response, next) => {
    const header = request.get("authorization");

    if (!header) {
      sendUnauthorized(
        response,
        "AUTH_TOKEN_REQUIRED",
        "Authentication is required."
      );
      return;
    }

    const match = /^Bearer\s+(\S+)$/i.exec(header);

    if (!match?.[1]) {
      sendUnauthorized(
        response,
        "AUTH_TOKEN_INVALID",
        "The access token is invalid."
      );
      return;
    }

    let subject: string;

    try {
      const { payload } = await jwtVerify(match[1], key, {
        algorithms: ["HS256"],
        issuer: TOKEN_ISSUER,
        audience: TOKEN_AUDIENCE
      });

      if (!payload.sub) {
        sendUnauthorized(
          response,
          "AUTH_TOKEN_INVALID",
          "The access token is invalid."
        );
        return;
      }

      subject = payload.sub;
    } catch (error) {
      if (error instanceof errors.JWTExpired) {
        sendUnauthorized(
          response,
          "AUTH_TOKEN_EXPIRED",
          "The access token has expired."
        );
      } else if (error instanceof errors.JOSEError) {
        sendUnauthorized(
          response,
          "AUTH_TOKEN_INVALID",
          "The access token is invalid."
        );
      } else {
        next(error);
      }
      return;
    }

    try {
      const user: AuthenticatedUser | null = await users.findById(subject);

      if (!user) {
        sendUnauthorized(
          response,
          "AUTH_TOKEN_INVALID",
          "The access token is invalid."
        );
        return;
      }

      request.authUser = user;
      next();
    } catch (error) {
      next(error);
    }
  };
}

export function requireRole(role: UserRole): RequestHandler {
  return (request, response, next) => {
    if (!request.authUser) {
      sendUnauthorized(
        response,
        "AUTH_TOKEN_REQUIRED",
        "Authentication is required."
      );
      return;
    }

    if (request.authUser.role !== role) {
      response.status(403).json({
        error: {
          code: "FORBIDDEN",
          message: "You do not have permission to access this resource."
        }
      });
      return;
    }

    next();
  };
}

export { TOKEN_AUDIENCE, TOKEN_ISSUER };
