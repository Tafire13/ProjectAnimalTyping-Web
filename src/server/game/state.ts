import { NeonStore } from "./neon-store";
import { GameStore, type GameStateStore } from "./store";

const globalForStore = globalThis as typeof globalThis & {
  __animalTypingStateStore?: GameStateStore;
};

/**
 * Pick the shared-state backend once per Function instance.
 *
 * Neon is preferred when DATABASE_URL is available because it is the resource
 * currently connected to the Vercel project. Otherwise fall back to Redis
 * (Upstash REST or TCP) and finally to in-memory storage for local use.
 */
export function getGameStateStore(): GameStateStore {
  if (globalForStore.__animalTypingStateStore) {
    return globalForStore.__animalTypingStateStore;
  }

  const databaseUrl = process.env.DATABASE_URL || process.env.POSTGRES_URL;
  const store: GameStateStore = databaseUrl
    ? new NeonStore(databaseUrl)
    : new GameStore();

  const backend = databaseUrl
    ? "neon"
    : store.shared
      ? "redis"
      : "memory";
  console.log(`[animal-typing] shared state backend: ${backend}`);

  globalForStore.__animalTypingStateStore = store;
  return store;
}
