import { randomUUID } from "node:crypto";
import { Redis as UpstashRedis } from "@upstash/redis";
import { Redis as Ioredis } from "ioredis";
import {
  ROOM_TTL_SECONDS,
  SESSION_TTL_SECONDS,
  type RoomRecord,
  type SessionRecord,
} from "./model";

const PREFIX = "animal-typing";
const ROOM_PREFIX = `${PREFIX}:room:`;
const SESSION_PREFIX = `${PREFIX}:session:`;
const LOCK_PREFIX = `${PREFIX}:lock:`;

interface SetOptions {
  nx?: boolean;
  ex?: number;
  px?: number;
}

/**
 * Thin adapter so the game can run on either Upstash's REST client or a plain
 * Redis server reached over TCP (Redis Cloud, self-hosted, etc.).
 */
interface RedisAdapter {
  get<T>(key: string): Promise<T | null>;
  set(key: string, value: unknown, options: SetOptions): Promise<"OK" | null>;
  del(key: string): Promise<void>;
  eval(script: string, keys: string[], args: string[]): Promise<unknown>;
}

export interface MutateOutcome<T> {
  value: T;
  removeRoom?: boolean;
  /** No-op actions should not bump updatedAt or write to Redis. */
  skipSave?: boolean;
}

export type MutationResult<T> =
  | { ok: true; room: RoomRecord | null; value: T }
  | { ok: false; error: string };

export interface GameStateStore {
  readonly shared: boolean;
  getRoom(code: string): Promise<RoomRecord | null>;
  createRoom(room: RoomRecord): Promise<boolean>;
  saveRoom(room: RoomRecord): Promise<void>;
  deleteRoom(code: string): Promise<void>;
  getSession(token: string): Promise<SessionRecord | null>;
  saveSession(token: string, session: SessionRecord): Promise<void>;
  deleteSession(token: string): Promise<void>;
  getShared<T>(key: string, fallback: T): Promise<T>;
  mutateShared<T>(key: string, fallback: T, mutate: (value: T) => T | Promise<T>): Promise<T>;
  mutateRoom<T>(
    code: string,
    mutate: (room: RoomRecord) => Promise<MutateOutcome<T>> | MutateOutcome<T>,
  ): Promise<MutationResult<T>>;
}

export class GameStore implements GameStateStore {
  private readonly redis: RedisAdapter | null;
  private readonly memoryRooms = new Map<string, RoomRecord>();
  private readonly memorySessions = new Map<string, SessionRecord>();
  private readonly memoryLocks = new Map<string, Promise<void>>();
  private readonly memoryShared = new Map<string, unknown>();

  constructor() {
    this.redis = getSharedRedis();
    if (!this.redis) {
      console.warn(
        "[animal-typing] No Redis configured; using single-instance memory storage.",
      );
    }
  }

  get shared(): boolean {
    return Boolean(this.redis);
  }

  async getRoom(code: string): Promise<RoomRecord | null> {
    if (this.redis) {
      return this.redis.get<RoomRecord>(roomKey(code));
    }
    const room = this.memoryRooms.get(code);
    return room ? structuredClone(room) : null;
  }

  async createRoom(room: RoomRecord): Promise<boolean> {
    room.updatedAt = Date.now();
    if (this.redis) {
      const result = await this.redis.set(roomKey(room.code), room, {
        nx: true,
        ex: ROOM_TTL_SECONDS,
      });
      return result === "OK";
    }
    if (this.memoryRooms.has(room.code)) return false;
    this.memoryRooms.set(room.code, structuredClone(room));
    return true;
  }

  async saveRoom(room: RoomRecord): Promise<void> {
    room.updatedAt = Date.now();
    if (this.redis) {
      await this.redis.set(roomKey(room.code), room, {
        ex: ROOM_TTL_SECONDS,
      });
      return;
    }
    this.memoryRooms.set(room.code, structuredClone(room));
  }

  async deleteRoom(code: string): Promise<void> {
    if (this.redis) {
      await this.redis.del(roomKey(code));
      return;
    }
    this.memoryRooms.delete(code);
  }

  async getSession(token: string): Promise<SessionRecord | null> {
    if (this.redis) {
      return this.redis.get<SessionRecord>(sessionKey(token));
    }
    const session = this.memorySessions.get(token);
    return session ? structuredClone(session) : null;
  }

  async saveSession(token: string, session: SessionRecord): Promise<void> {
    if (this.redis) {
      await this.redis.set(sessionKey(token), session, {
        ex: SESSION_TTL_SECONDS,
      });
      return;
    }
    this.memorySessions.set(token, structuredClone(session));
  }

  async deleteSession(token: string): Promise<void> {
    if (this.redis) {
      await this.redis.del(sessionKey(token));
      return;
    }
    this.memorySessions.delete(token);
  }

  async getShared<T>(key: string, fallback: T): Promise<T> {
    const storageKey = sharedKey(key);
    if (this.redis) {
      return (await this.redis.get<T>(storageKey)) ?? structuredClone(fallback);
    }
    return structuredClone((this.memoryShared.get(storageKey) as T | undefined) ?? fallback);
  }

  async mutateShared<T>(
    key: string,
    fallback: T,
    mutate: (value: T) => T | Promise<T>,
  ): Promise<T> {
    const storageKey = sharedKey(key);
    if (this.redis) {
      const lockToken = await this.acquireRedisLock(storageKey);
      if (!lockToken) throw new Error("ข้อมูลจัดอันดับกำลังถูกอัปเดต กรุณาลองอีกครั้ง");
      try {
        const current = (await this.redis.get<T>(storageKey)) ?? structuredClone(fallback);
        const next = await mutate(current);
        await this.redis.set(storageKey, next, {});
        return next;
      } finally {
        await this.releaseRedisLock(storageKey, lockToken);
      }
    }
    return this.withMemoryLock(storageKey, async () => {
      const current = structuredClone((this.memoryShared.get(storageKey) as T | undefined) ?? fallback);
      const next = await mutate(current);
      this.memoryShared.set(storageKey, structuredClone(next));
      return next;
    });
  }

  async mutateRoom<T>(
    code: string,
    mutate: (room: RoomRecord) => Promise<MutateOutcome<T>> | MutateOutcome<T>,
  ): Promise<MutationResult<T>> {
    if (this.redis) {
      const lockToken = await this.acquireRedisLock(code);
      if (!lockToken) {
        return {
          ok: false,
          error: "ห้องกำลังประมวลผลอยู่ กรุณาลองอีกครั้ง",
        };
      }
      try {
        const room = await this.getRoom(code);
        if (!room) {
          return { ok: false, error: "ไม่พบห้องนี้ ตรวจสอบรหัสห้องอีกครั้ง" };
        }
        const outcome = await mutate(room);
        if (outcome.removeRoom) {
          await this.deleteRoom(code);
          return { ok: true, room: null, value: outcome.value };
        }
        if (!outcome.skipSave) {
          await this.saveRoom(room);
        }
        return { ok: true, room, value: outcome.value };
      } finally {
        await this.releaseRedisLock(code, lockToken);
      }
    }

    return this.withMemoryLock(code, async () => {
      const room = await this.getRoom(code);
      if (!room) {
        return { ok: false, error: "ไม่พบห้องนี้ ตรวจสอบรหัสห้องอีกครั้ง" };
      }
      const outcome = await mutate(room);
      if (outcome.removeRoom) {
        await this.deleteRoom(code);
        return { ok: true, room: null, value: outcome.value };
      }
      if (!outcome.skipSave) {
        await this.saveRoom(room);
      }
      return { ok: true, room, value: outcome.value };
    });
  }

  private async acquireRedisLock(code: string): Promise<string | null> {
    const token = randomUUID();
    for (let attempt = 0; attempt < 40; attempt += 1) {
      try {
        const result = await this.redis!.set(lockKey(code), token, {
          nx: true,
          px: 5000,
        });
        if (result === "OK") return token;
      } catch (error) {
        console.error("[animal-typing] failed to acquire room lock", error);
        return null;
      }
      await sleep(25 + Math.random() * 35);
    }
    return null;
  }

  private async releaseRedisLock(code: string, token: string): Promise<void> {
    try {
      await this.redis!.eval(
        "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end",
        [lockKey(code)],
        [token],
      );
    } catch (error) {
      console.error("[animal-typing] failed to release room lock", error);
    }
  }

  private async withMemoryLock<T>(
    code: string,
    work: () => Promise<T>,
  ): Promise<T> {
    const previous = this.memoryLocks.get(code) ?? Promise.resolve();
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const queued = previous.then(() => gate);
    this.memoryLocks.set(code, queued);

    await previous;
    try {
      return await work();
    } finally {
      release();
      if (this.memoryLocks.get(code) === queued) {
        this.memoryLocks.delete(code);
      }
    }
  }
}

class UpstashAdapter implements RedisAdapter {
  constructor(private readonly client: UpstashRedis) {}

  async get<T>(key: string): Promise<T | null> {
    const value = await this.client.get<T>(key);
    return value ?? null;
  }

  async set(
    key: string,
    value: unknown,
    options: SetOptions,
  ): Promise<"OK" | null> {
    // Upstash types SET options as a strict discriminated union; our three
    // call sites always produce a valid NX/EX/PX combination.
    const result = await this.client.set(key, value, options as never);
    return result === "OK" ? "OK" : null;
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async eval(
    script: string,
    keys: string[],
    args: string[],
  ): Promise<unknown> {
    return this.client.eval(script, keys, args);
  }
}

class IoredisAdapter implements RedisAdapter {
  constructor(private readonly client: Ioredis) {}

  async get<T>(key: string): Promise<T | null> {
    const raw = await this.client.get(key);
    if (raw == null) return null;
    try {
      return JSON.parse(raw) as T;
    } catch (error) {
      console.error("[animal-typing] invalid JSON in Redis key", key, error);
      return null;
    }
  }

  async set(
    key: string,
    value: unknown,
    options: SetOptions,
  ): Promise<"OK" | null> {
    const args: Array<string | number> = [key, JSON.stringify(value)];
    if (options.nx) args.push("NX");
    if (options.px != null) {
      args.push("PX", options.px);
    } else if (options.ex != null) {
      args.push("EX", options.ex);
    }
    // ioredis' overloads do not model the variadic form, so widen the call.
    const client = this.client as unknown as {
      set: (...params: Array<string | number>) => Promise<"OK" | null>;
    };
    const result = await client.set(...args);
    return result === "OK" ? "OK" : null;
  }

  async del(key: string): Promise<void> {
    await this.client.del(key);
  }

  async eval(
    script: string,
    keys: string[],
    args: string[],
  ): Promise<unknown> {
    return this.client.eval(script, keys.length, ...keys, ...args);
  }
}

function roomKey(code: string): string {
  return `${ROOM_PREFIX}${code}`;
}

function sessionKey(token: string): string {
  return `${SESSION_PREFIX}${token}`;
}

function lockKey(code: string): string {
  return `${LOCK_PREFIX}${code}`;
}

function sharedKey(key: string): string {
  return `${PREFIX}:shared:${key}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

const globalForRedis = globalThis as typeof globalThis & {
  __animalTypingRedis?: RedisAdapter | null;
};

function getSharedRedis(): RedisAdapter | null {
  if ("__animalTypingRedis" in globalForRedis) {
    return globalForRedis.__animalTypingRedis ?? null;
  }
  const adapter = createRedisClient();
  globalForRedis.__animalTypingRedis = adapter;
  return adapter;
}

function createRedisClient(): RedisAdapter | null {
  const restUrl =
    process.env.UPSTASH_REDIS_REST_URL || process.env.KV_REST_API_URL;
  const restToken =
    process.env.UPSTASH_REDIS_REST_TOKEN || process.env.KV_REST_API_TOKEN;
  if (restUrl && restToken) {
    return new UpstashAdapter(new UpstashRedis({ url: restUrl, token: restToken }));
  }

  const tcpUrl = process.env.KV_URL || process.env.REDIS_URL;
  if (!tcpUrl) return null;

  let parsed: URL;
  try {
    parsed = new URL(tcpUrl);
  } catch {
    return null;
  }

  // Some Upstash/Vercel integrations only expose the TCP connection string.
  // Upstash serves the same token over HTTPS, so derive the REST endpoint.
  if (
    parsed.protocol === "rediss:" &&
    parsed.hostname.endsWith(".upstash.io") &&
    parsed.password
  ) {
    return new UpstashAdapter(
      new UpstashRedis({
        url: `https://${parsed.hostname}`,
        token: decodeURIComponent(parsed.password),
      }),
    );
  }

  if (parsed.protocol !== "redis:" && parsed.protocol !== "rediss:") {
    return null;
  }

  const client = new Ioredis(tcpUrl, {
    lazyConnect: true,
    connectTimeout: 8_000,
    maxRetriesPerRequest: 3,
    enableReadyCheck: true,
    retryStrategy: (times) => Math.min(times * 200, 2_000),
  });
  client.on("error", (error) => {
    console.error("[animal-typing] redis connection error", error.message);
  });
  return new IoredisAdapter(client);
}
