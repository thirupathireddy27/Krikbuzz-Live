export type UserRole = "FAN" | "ADMIN";

export interface AuthenticatedUser {
  id: string;
  name: string;
  email: string;
  role: UserRole;
}

export interface UserWithPassword extends AuthenticatedUser {
  passwordHash: string;
}

export interface NewFanUser {
  name: string;
  email: string;
  passwordHash: string;
  role: "FAN";
}

export class DuplicateEmailError extends Error {
  constructor() {
    super("A user with this email already exists.");
    this.name = "DuplicateEmailError";
  }
}

export interface UserRepository {
  findByEmail(email: string): Promise<UserWithPassword | null>;
  findById(id: string): Promise<AuthenticatedUser | null>;
  createFan(input: NewFanUser): Promise<UserWithPassword>;
}
