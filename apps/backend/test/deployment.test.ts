import assert from "node:assert/strict";
import { describe, it } from "node:test";
import request from "supertest";
import { createApp } from "../src/app.js";
import type {
  AuthenticatedUser,
  UserRepository,
  UserWithPassword
} from "../src/auth/user-repository.js";

class EmptyUserRepository implements UserRepository {
  async findByEmail(): Promise<UserWithPassword | null> {
    return null;
  }
  async findById(): Promise<AuthenticatedUser | null> {
    return null;
  }
  async createFan(): Promise<UserWithPassword> {
    throw new Error("Not used by deployment tests.");
  }
}

describe("production deployment configuration", () => {
  it("returns the exact health response", async () => {
    const app = createApp({
      users: new EmptyUserRepository(),
      jwtSecret: "deployment-test-secret-at-least-32-bytes",
      corsOrigin: "https://app.example.com"
    });

    const response = await request(app).get("/api/health");
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { status: "ok" });
  });

  it("allows configured production origins and rejects other origins", async () => {
    const app = createApp({
      users: new EmptyUserRepository(),
      jwtSecret: "deployment-test-secret-at-least-32-bytes",
      corsOrigin: "https://app.example.com,https://admin.example.com"
    });

    const allowed = await request(app)
      .get("/api/health")
      .set("Origin", "https://app.example.com");
    const denied = await request(app)
      .get("/api/health")
      .set("Origin", "https://attacker.example.com");

    assert.equal(allowed.status, 200);
    assert.equal(
      allowed.headers["access-control-allow-origin"],
      "https://app.example.com"
    );
    assert.equal(denied.status, 200);
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
  });

  it("returns CORS preflight headers for the Railway frontend origin", async () => {
    const frontendOrigin =
      "https://krikbuzz-frontend-production.up.railway.app";
    const app = createApp({
      users: new EmptyUserRepository(),
      jwtSecret: "deployment-test-secret-at-least-32-bytes",
      corsOrigin: frontendOrigin
    });

    const allowed = await request(app)
      .options("/api/matches")
      .set("Origin", frontendOrigin)
      .set("Access-Control-Request-Method", "GET");
    const denied = await request(app)
      .options("/api/matches")
      .set("Origin", "https://attacker.example.com")
      .set("Access-Control-Request-Method", "GET");

    assert.equal(allowed.status, 204);
    assert.equal(
      allowed.headers["access-control-allow-origin"],
      frontendOrigin
    );
    assert.equal(
      allowed.headers["access-control-allow-methods"],
      "GET,POST,OPTIONS"
    );
    assert.notEqual(
      denied.headers["access-control-allow-origin"],
      frontendOrigin
    );
    assert.equal(denied.headers["access-control-allow-origin"], undefined);
  });

  it("allows the known Railway frontend origin even with stale CORS configuration", async () => {
    const frontendOrigin =
      "https://krikbuzz-frontend-production.up.railway.app";
    const app = createApp({
      users: new EmptyUserRepository(),
      jwtSecret: "deployment-test-secret-at-least-32-bytes",
      corsOrigin: "https://app.example.com"
    });

    const response = await request(app)
      .get("/api/health")
      .set("Origin", frontendOrigin);

    assert.equal(response.status, 200);
    assert.equal(
      response.headers["access-control-allow-origin"],
      frontendOrigin
    );
  });

  it("does not expose secrets in JSON parse errors", async () => {
    const app = createApp({
      users: new EmptyUserRepository(),
      jwtSecret: "deployment-test-secret-at-least-32-bytes"
    });

    const response = await request(app)
      .post("/api/auth/login")
      .set("Content-Type", "application/json")
      .send("{");

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, "INVALID_JSON");
    assert.doesNotMatch(
      JSON.stringify(response.body),
      /JWT_SECRET|DATABASE_URL|REDIS_URL|GEMINI_API_KEY/
    );
  });
});
