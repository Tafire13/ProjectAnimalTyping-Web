import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import type { AuthUser } from "@/lib/protocol";

export const AUTH_STATE_KEY = "accounts-v1";
export const AUTH_SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface AuthAccount extends AuthUser {
  normalizedName: string;
  passwordSalt: string;
  passwordHash: string;
  createdAt: number;
}

export interface AuthSession {
  accountId: string;
  expiresAt: number;
}

export interface AuthState {
  accounts: Record<string, AuthAccount>;
  sessions: Record<string, AuthSession>;
}

export function emptyAuthState(): AuthState {
  return { accounts: {}, sessions: {} };
}

export function cleanDisplayName(value: unknown): { displayName: string; normalizedName: string } | null {
  const displayName = [...String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()]
    .slice(0, 16)
    .join("")
    .trim();
  if (displayName.length < 2) return null;
  return {
    displayName,
    normalizedName: displayName.normalize("NFKC").toLocaleLowerCase("en-US"),
  };
}

export function validPassword(value: unknown): value is string {
  return typeof value === "string" && Array.from(value).length >= 8 && Array.from(value).length <= 128;
}

export function hashAuthToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function derivePasswordHash(password: string, saltHex: string): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(password, Buffer.from(saltHex, "hex"), 64, {
      N: 1 << 15,
      r: 8,
      p: 1,
      maxmem: 64 * 1024 * 1024,
    }, (error, derivedKey) => {
      if (error) reject(error);
      else resolve(derivedKey);
    });
  });
}

export async function verifyPassword(
  account: AuthAccount | undefined,
  password: string,
): Promise<boolean> {
  const salt = account?.passwordSalt ?? "d7e4f807a018711d3fd91b27ab1bb502";
  const expected = account
    ? Buffer.from(account.passwordHash, "hex")
    : Buffer.alloc(64, 0);
  const actual = await derivePasswordHash(password, salt);
  return timingSafeEqual(actual, expected);
}

export function createAccount(
  displayName: string,
  normalizedName: string,
  salt: string,
  passwordHash: string,
): AuthAccount {
  return {
    id: randomUUID(),
    displayName,
    normalizedName,
    passwordSalt: salt,
    passwordHash,
    createdAt: Date.now(),
  };
}

export function makeAuthToken(): string {
  return randomBytes(32).toString("base64url");
}

export function addAuthSession(state: AuthState, accountId: string, token: string): void {
  const now = Date.now();
  for (const [key, session] of Object.entries(state.sessions)) {
    if (session.expiresAt <= now) delete state.sessions[key];
  }
  state.sessions[hashAuthToken(token)] = {
    accountId,
    expiresAt: now + AUTH_SESSION_TTL_MS,
  };
}

export function resolveAuthSession(
  state: AuthState,
  token: string,
): AuthAccount | null {
  const now = Date.now();
  const key = hashAuthToken(token);
  const session = state.sessions[key];
  if (!session || session.expiresAt <= now) {
    if (session) delete state.sessions[key];
    return null;
  }
  return Object.values(state.accounts).find((account) => account.id === session.accountId) ?? null;
}

export function removeAuthSession(state: AuthState, token: string): void {
  delete state.sessions[hashAuthToken(token)];
}
