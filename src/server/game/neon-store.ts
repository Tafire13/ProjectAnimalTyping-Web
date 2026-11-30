import { neon } from "@neondatabase/serverless";
import {
  ROOM_TTL_SECONDS,
  SESSION_TTL_SECONDS,
  type RoomRecord,
  type SessionRecord,
} from "./model";
import type {
  GameStateStore,
  MutateOutcome,
  MutationResult,
} from "./store";

const TABLE = "animal_typing_kv";
const PREFIX = "animal-typing";
const ROOM_PREFIX = `${PREFIX}:room:`;
const SESSION_PREFIX = `${PREFIX}:session:`;

interface KvRow {
  value: unknown;
  version: string | number;
}

/**
 * Shared game state on Postgres (Neon HTTP driver).
 *
 * The schema is a tiny versioned key/value table. Room mutations use
 * optimistic concurrency: read the row + version, run the mutation, then
 * update only if the version still matches. Losing writers retry with a fresh
 * copy, so no long-lived database locks are required.
 */
export class NeonStore implements GameStateStore {
  private readonly sql;
  private schemaReady: Promise<void> | null = null;
  private lastCleanupAt = 0;

  constructor(connectionString: string) {
    this.sql = neon(connectionString);
  }

  get shared(): boolean {
    return true;
  }

  async getRoom(code: string): Promise<RoomRecord | null> {
    const row = await this.getRow<RoomRecord>(roomKey(code));
    return row ? row.value : null;
  }

  async createRoom(room: RoomRecord): Promise<boolean> {
    await this.ensureSchema();
    room.updatedAt = Date.now();

    const rows = (await this.sql.query(
      `INSERT INTO ${TABLE} (key, value, version, expires_at)
       VALUES ($1, $2::jsonb, 0, now() + ($3::int * interval '1 second'))
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value,
             version = ${TABLE}.version + 1,
             expires_at = EXCLUDED.expires_at
         WHERE ${TABLE}.expires_at IS NOT NULL AND ${TABLE}.expires_at <= now()
       RETURNING key`,
      [roomKey(room.code), JSON.stringify(room), ROOM_TTL_SECONDS],
    )) as unknown[];

    void this.cleanupExpired();
    return rows.length > 0;
  }

  async saveRoom(room: RoomRecord): Promise<void> {
    await this.ensureSchema();
    room.updatedAt = Date.now();
    await this.put(roomKey(room.code), room, ROOM_TTL_SECONDS);
  }

  async deleteRoom(code: string): Promise<void> {
    await this.ensureSchema();
    await this.sql.query(`DELETE FROM ${TABLE} WHERE key = $1`, [roomKey(code)]);
  }

  async getSession(token: string): Promise<SessionRecord | null> {
    const row = await this.getRow<SessionRecord>(sessionKey(token));
    return row ? row.value : null;
  }

  async saveSession(token: string, session: SessionRecord): Promise<void> {
    await this.ensureSchema();
    await this.put(sessionKey(token), session, SESSION_TTL_SECONDS);
  }

  async deleteSession(token: string): Promise<void> {
    await this.ensureSchema();
    await this.sql.query(`DELETE FROM ${TABLE} WHERE key = $1`, [
      sessionKey(token),
    ]);
  }

  async getShared<T>(key: string, fallback: T): Promise<T> {
    const row = await this.getRow<T>(sharedKey(key));
    return row ? row.value : structuredClone(fallback);
  }

  async mutateShared<T>(
    key: string,
    fallback: T,
    mutate: (value: T) => T | Promise<T>,
  ): Promise<T> {
    await this.ensureSchema();
    const storageKey = sharedKey(key);
    await this.sql.query(
      `INSERT INTO ${TABLE} (key, value, version, expires_at)
       VALUES ($1, $2::jsonb, 0, NULL)
       ON CONFLICT (key) DO NOTHING`,
      [storageKey, JSON.stringify(fallback)],
    );

    for (let attempt = 0; attempt < 20; attempt += 1) {
      const row = await this.getRow<T>(storageKey);
      if (!row) continue;
      const next = await mutate(row.value);
      const updated = (await this.sql.query(
        `UPDATE ${TABLE}
         SET value = $2::jsonb,
             version = version + 1,
             expires_at = NULL
         WHERE key = $1 AND version = $3
         RETURNING key`,
        [storageKey, JSON.stringify(next), String(row.version)],
      )) as unknown[];
      if (updated.length > 0) return next;
      await sleep(20 + Math.random() * 50);
    }
    throw new Error("คิวจัดอันดับมีผู้เล่นจำนวนมาก กรุณาลองอีกครั้ง");
  }

  async mutateRoom<T>(
    code: string,
    mutate: (room: RoomRecord) => Promise<MutateOutcome<T>> | MutateOutcome<T>,
  ): Promise<MutationResult<T>> {
    await this.ensureSchema();
    const key = roomKey(code);

    for (let attempt = 0; attempt < 12; attempt += 1) {
      const row = await this.getRow<RoomRecord>(key);
      if (!row) {
        return { ok: false, error: "ไม่พบห้องนี้ ตรวจสอบรหัสห้องอีกครั้ง" };
      }

      const room = row.value;
      const outcome = await mutate(room);

      if (outcome.removeRoom) {
        const deleted = (await this.sql.query(
          `DELETE FROM ${TABLE}
           WHERE key = $1 AND version = $2
           RETURNING key`,
          [key, String(row.version)],
        )) as unknown[];
        if (deleted.length > 0) {
          return { ok: true, room: null, value: outcome.value };
        }
      } else if (outcome.skipSave) {
        return { ok: true, room, value: outcome.value };
      } else {
        room.updatedAt = Date.now();
        const updated = (await this.sql.query(
          `UPDATE ${TABLE}
           SET value = $2::jsonb,
               version = version + 1,
               expires_at = now() + ($3::int * interval '1 second')
           WHERE key = $1 AND version = $4
           RETURNING key`,
          [key, JSON.stringify(room), ROOM_TTL_SECONDS, String(row.version)],
        )) as unknown[];
        if (updated.length > 0) {
          return { ok: true, room, value: outcome.value };
        }
      }

      await sleep(20 + Math.random() * 40);
    }

    return {
      ok: false,
      error: "ห้องมีการอัปเดตบ่อย กรุณาลองอีกครั้ง",
    };
  }

  private async ensureSchema(): Promise<void> {
    if (!this.schemaReady) {
      this.schemaReady = (async () => {
        await this.sql.query(
          `CREATE TABLE IF NOT EXISTS ${TABLE} (
             key text PRIMARY KEY,
             value jsonb NOT NULL,
             version bigint NOT NULL DEFAULT 0,
             expires_at timestamptz
           )`,
        );
        await this.sql.query(
          `CREATE INDEX IF NOT EXISTS ${TABLE}_expires_at_idx
           ON ${TABLE} (expires_at)`,
        );
      })().catch((error) => {
        this.schemaReady = null;
        throw error;
      });
    }
    await this.schemaReady;
  }

  private async getRow<T>(key: string): Promise<{ value: T; version: string | number } | null> {
    await this.ensureSchema();
    const rows = (await this.sql.query(
      `SELECT value, version
       FROM ${TABLE}
       WHERE key = $1
         AND (expires_at IS NULL OR expires_at > now())`,
      [key],
    )) as KvRow[];

    const row = rows[0];
    if (!row) return null;

    let value = row.value;
    if (typeof value === "string") {
      try {
        value = JSON.parse(value);
      } catch {
        return null;
      }
    }
    if (!value || typeof value !== "object") return null;
    return { value: value as T, version: row.version };
  }

  private async put(key: string, value: unknown, ttlSeconds: number): Promise<void> {
    await this.sql.query(
      `INSERT INTO ${TABLE} (key, value, version, expires_at)
       VALUES ($1, $2::jsonb, 0, now() + ($3::int * interval '1 second'))
       ON CONFLICT (key) DO UPDATE
         SET value = EXCLUDED.value,
             version = ${TABLE}.version + 1,
             expires_at = EXCLUDED.expires_at`,
      [key, JSON.stringify(value), ttlSeconds],
    );
  }

  private async cleanupExpired(): Promise<void> {
    const now = Date.now();
    if (now - this.lastCleanupAt < 5 * 60_000) return;
    this.lastCleanupAt = now;
    try {
      await this.sql.query(
        `DELETE FROM ${TABLE} WHERE expires_at IS NOT NULL AND expires_at <= now()`,
      );
    } catch (error) {
      console.error("[animal-typing] expired row cleanup failed", error);
    }
  }
}

function roomKey(code: string): string {
  return `${ROOM_PREFIX}${code}`;
}

function sessionKey(token: string): string {
  return `${SESSION_PREFIX}${token}`;
}

function sharedKey(key: string): string {
  return `${PREFIX}:shared:${key}`;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
