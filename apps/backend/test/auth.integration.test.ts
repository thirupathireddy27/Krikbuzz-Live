import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beforeEach, describe, it } from "node:test";
import bcrypt from "bcryptjs";
import { SignJWT } from "jose";
import request from "supertest";
import { createApp } from "../src/app.js";
import {
  DuplicateEmailError,
  type AuthenticatedUser,
  type NewFanUser,
  type UserRepository,
  type UserWithPassword
} from "../src/auth/user-repository.js";

const jwtSecret = "integration-test-secret-that-is-long-enough";
const jwtKey = new TextEncoder().encode(jwtSecret);
const fanSignup = {
  email: "user@example.com",
  password: "password123",
  name: "User"
};

class InMemoryUserRepository implements UserRepository {
  private readonly users: UserWithPassword[] = [];

  async findByEmail(email: string): Promise<UserWithPassword | null> {
    return this.users.find((user) => user.email === email) ?? null;
  }

  async findById(id: string): Promise<AuthenticatedUser | null> {
    const user = this.users.find((candidate) => candidate.id === id);

    if (!user) {
      return null;
    }

    return {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role
    };
  }

  async createFan(input: NewFanUser): Promise<UserWithPassword> {
    if (await this.findByEmail(input.email)) {
      throw new DuplicateEmailError();
    }

    const user: UserWithPassword = {
      ...input,
      id: randomUUID()
    };

    this.users.push(user);
    return user;
  }

  async addAdmin(): Promise<UserWithPassword> {
    const user: UserWithPassword = {
      id: "admin-user-id",
      name: "Admin",
      email: "admin@example.com",
      passwordHash: await bcrypt.hash("AdminPass123", 4),
      role: "ADMIN"
    };

    this.users.push(user);
    return user;
  }
}

describe("authentication and authorization integration", () => {
  let users: InMemoryUserRepository;
  let app: ReturnType<typeof createApp>;

  beforeEach(async () => {
    users = new InMemoryUserRepository();
    await users.addAdmin();
    app = createApp({ users, jwtSecret });
  });

  it("signs up a fan and never returns the password hash", async () => {
    const response = await request(app)
      .post("/api/auth/signup")
      .send(fanSignup);

    assert.equal(response.status, 201);
    assert.equal(response.body.user.email, fanSignup.email);
    assert.equal(response.body.user.role, "FAN");
    assert.equal(typeof response.body.token, "string");
    assert.equal("passwordHash" in response.body.user, false);
  });

  it("rejects duplicate signup with a conflict response", async () => {
    await request(app).post("/api/auth/signup").send(fanSignup);
    const response = await request(app)
      .post("/api/auth/signup")
      .send(fanSignup);

    assert.equal(response.status, 409);
    assert.equal(response.body.error.code, "EMAIL_IN_USE");
  });

  it("logs in with valid credentials", async () => {
    await request(app).post("/api/auth/signup").send(fanSignup);
    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: fanSignup.email, password: fanSignup.password });

    assert.equal(response.status, 200);
    assert.equal(response.body.user.role, "FAN");
    assert.equal(typeof response.body.token, "string");
    assert.equal("passwordHash" in response.body.user, false);
  });

  it("rejects an invalid password without disclosing which credential failed", async () => {
    await request(app).post("/api/auth/signup").send(fanSignup);
    const response = await request(app)
      .post("/api/auth/login")
      .send({ email: fanSignup.email, password: "incorrect123" });

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, "INVALID_CREDENTIALS");
  });

  it("rejects a signup attempt that tries to assign ADMIN", async () => {
    const response = await request(app)
      .post("/api/auth/signup")
      .send({ ...fanSignup, role: "ADMIN" });

    assert.equal(response.status, 400);
    assert.equal(response.body.error.code, "VALIDATION_ERROR");
  });

  it("rejects unauthenticated access to the admin endpoint", async () => {
    const response = await request(app).get("/api/admin/health");

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, "AUTH_TOKEN_REQUIRED");
  });

  it("rejects an invalid access token", async () => {
    const response = await request(app)
      .get("/api/admin/health")
      .set("Authorization", "Bearer not-a-jwt");

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, "AUTH_TOKEN_INVALID");
  });

  it("rejects an expired access token", async () => {
    const now = Math.floor(Date.now() / 1000);
    const expiredToken = await new SignJWT({})
      .setProtectedHeader({ alg: "HS256" })
      .setSubject("admin-user-id")
      .setIssuer("krikbuzz-live")
      .setAudience("krikbuzz-api")
      .setIssuedAt(now - 10)
      .setExpirationTime(now - 1)
      .sign(jwtKey);
    const response = await request(app)
      .get("/api/admin/health")
      .set("Authorization", `Bearer ${expiredToken}`);

    assert.equal(response.status, 401);
    assert.equal(response.body.error.code, "AUTH_TOKEN_EXPIRED");
  });

  it("forbids a fan from accessing the admin endpoint", async () => {
    const signup = await request(app).post("/api/auth/signup").send(fanSignup);
    const response = await request(app)
      .get("/api/admin/health")
      .set("Authorization", `Bearer ${signup.body.token}`);

    assert.equal(response.status, 403);
    assert.equal(response.body.error.code, "FORBIDDEN");
  });

  it("allows an admin to access the protected endpoint", async () => {
    const login = await request(app)
      .post("/api/auth/login")
      .send({ email: "admin@example.com", password: "AdminPass123" });
    const response = await request(app)
      .get("/api/admin/health")
      .set("Authorization", `Bearer ${login.body.token}`);

    assert.equal(login.status, 200);
    assert.equal(response.status, 200);
    assert.deepEqual(response.body, { status: "ok" });
  });
});
