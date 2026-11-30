import { randomUUID } from "node:crypto";

export type RankedSize = 2 | 3 | 4;

export interface RankedQueueEntry {
  accountId: string;
  name: string;
  avatar: string;
  size: RankedSize;
  queuedAt: number;
}

export interface RankedMatchPlayer extends RankedQueueEntry {
  accepted: boolean;
  playerId?: string;
}

export interface RankedMatch {
  id: string;
  size: RankedSize;
  players: RankedMatchPlayer[];
  createdAt: number;
  deadlineAt: number;
  phase: "confirm" | "creating" | "matched" | "cancelled";
  roomCode?: string;
  settled?: boolean;
}

export interface RankedProfile {
  name: string;
  avatar: string;
  /** Public rank points. Older profiles also used this value as their matchmaking rating. */
  ratings: Record<string, number>;
  /** Hidden skill ratings used only for matchmaking and expected-result calculations. */
  mmr?: Record<string, number>;
  played: Record<string, number>;
}

export interface RankedState {
  queues: Record<string, RankedQueueEntry[]>;
  matches: Record<string, RankedMatch>;
  profiles: Record<string, RankedProfile>;
}

export type RankedStatus =
  | { kind: "idle" }
  | { kind: "searching"; size: RankedSize; queuedAt: number; rating: number }
  | {
      kind: "confirm";
      matchId: string;
      size: RankedSize;
      players: Array<{ name: string; avatar: string; accepted: boolean }>;
      deadlineAt: number;
      rating: number;
    }
  | { kind: "creating"; size: RankedSize; rating: number }
  | { kind: "matched"; size: RankedSize; roomCode: string; rating: number };

export const RANKED_STATE_KEY = "ranked-v1";
export const MATCH_CONFIRM_MS = 20_000;
export const QUEUE_TTL_MS = 10 * 60_000;

export function emptyRankedState(): RankedState {
  return { queues: { "2": [], "3": [], "4": [] }, matches: {}, profiles: {} };
}

export function rankedRating(state: RankedState, accountId: string, size: RankedSize): number {
  return state.profiles[accountId]?.ratings[String(size)] ?? 600;
}

export function rankedMmr(state: RankedState, accountId: string, size: RankedSize): number {
  const profile = state.profiles[accountId];
  const key = String(size);
  // Migrate existing profiles smoothly: their old rating becomes their initial hidden MMR.
  return profile?.mmr?.[key] ?? profile?.ratings[key] ?? 600;
}

export function rankedStatus(state: RankedState, accountId: string): RankedStatus {
  const profile = state.profiles[accountId];
  const match = Object.values(state.matches).find(
    (entry) => entry.players.some((player) => player.accountId === accountId) &&
      (entry.phase === "confirm" || entry.phase === "creating" || entry.phase === "matched"),
  );
  if (match?.phase === "matched" && match.roomCode) {
    return {
      kind: "matched",
      size: match.size,
      roomCode: match.roomCode,
      rating: rankedRating(state, accountId, match.size),
    };
  }
  if (match?.phase === "creating") {
    return { kind: "creating", size: match.size, rating: rankedRating(state, accountId, match.size) };
  }
  if (match) {
    return {
      kind: "confirm",
      matchId: match.id,
      size: match.size,
      players: match.players.map(({ name, avatar, accepted }) => ({ name, avatar, accepted })),
      deadlineAt: match.deadlineAt,
      rating: rankedRating(state, accountId, match.size),
    };
  }
  for (const size of [2, 3, 4] as const) {
    const queued = state.queues[String(size)]?.find((entry) => entry.accountId === accountId);
    if (queued) {
      return {
        kind: "searching",
        size,
        queuedAt: queued.queuedAt,
        rating: rankedRating(state, accountId, size),
      };
    }
  }
  return { kind: "idle" };
}

export function startRankedSearch(
  state: RankedState,
  entry: RankedQueueEntry,
  now = Date.now(),
): RankedMatch | null {
  pruneRankedState(state, now);
  const current = rankedStatus(state, entry.accountId);
  if (current.kind !== "idle") return null;

  const profile = state.profiles[entry.accountId] ?? {
    name: entry.name,
    avatar: entry.avatar,
    ratings: {},
    played: {},
  };
  profile.name = entry.name;
  profile.avatar = entry.avatar;
  state.profiles[entry.accountId] = profile;
  const queue = state.queues[String(entry.size)] ?? [];
  queue.push({ ...entry, queuedAt: now });
  queue.sort((a, b) => a.queuedAt - b.queuedAt);
  state.queues[String(entry.size)] = queue;
  return tryCreateRankedMatch(state, entry.size, now);
}

export function tryCreateRankedMatch(
  state: RankedState,
  size: RankedSize,
  now = Date.now(),
): RankedMatch | null {
  const queue = state.queues[String(size)] ?? [];
  if (!canCreateRankedMatch(state, size, now)) return null;
  queue.sort((a, b) => a.queuedAt - b.queuedAt);
  const anchor = queue[0];
  const waitSeconds = Math.max(0, (now - anchor.queuedAt) / 1000);
  const ratingWindow = Math.min(1200, 150 + Math.floor(waitSeconds / 15) * 100);
  const anchorRating = rankedMmr(state, anchor.accountId, size);
  const eligible = queue
    .filter((entry) => Math.abs(rankedMmr(state, entry.accountId, size) - anchorRating) <= ratingWindow)
    .sort((a, b) =>
      Math.abs(rankedMmr(state, a.accountId, size) - anchorRating) -
        Math.abs(rankedMmr(state, b.accountId, size) - anchorRating) ||
      a.queuedAt - b.queuedAt,
    );
  if (eligible.length < size) return null;
  const selected = eligible.slice(0, size);
  const selectedIds = new Set(selected.map((entry) => entry.accountId));
  state.queues[String(size)] = queue.filter((entry) => !selectedIds.has(entry.accountId));
  const players = selected.map((player) => ({ ...player, accepted: false }));
  const match: RankedMatch = {
    id: randomUUID(),
    size,
    players,
    createdAt: now,
    deadlineAt: now + MATCH_CONFIRM_MS,
    phase: "confirm",
  };
  state.matches[match.id] = match;
  return match;
}

export function canCreateRankedMatch(state: RankedState, size: RankedSize, now = Date.now()): boolean {
  const queue = state.queues[String(size)] ?? [];
  if (queue.length < size) return false;
  const anchor = [...queue].sort((a, b) => a.queuedAt - b.queuedAt)[0];
  const waitSeconds = Math.max(0, (now - anchor.queuedAt) / 1000);
  const ratingWindow = Math.min(1200, 150 + Math.floor(waitSeconds / 15) * 100);
  const anchorRating = rankedMmr(state, anchor.accountId, size);
  return queue.filter((entry) =>
    Math.abs(rankedMmr(state, entry.accountId, size) - anchorRating) <= ratingWindow,
  ).length >= size;
}

export function cancelRankedSearch(state: RankedState, accountId: string): void {
  for (const size of [2, 3, 4] as const) {
    state.queues[String(size)] = (state.queues[String(size)] ?? []).filter(
      (entry) => entry.accountId !== accountId,
    );
  }
  for (const match of Object.values(state.matches)) {
    if (match.phase !== "confirm" || !match.players.some((player) => player.accountId === accountId)) continue;
    cancelMatch(state, match, accountId);
  }
}

export function acceptRankedMatch(
  state: RankedState,
  accountId: string,
  matchId: string,
  accept: boolean,
  now = Date.now(),
): RankedMatch | null {
  pruneRankedState(state, now);
  const match = state.matches[matchId];
  if (!match || match.phase !== "confirm") return null;
  const player = match.players.find((entry) => entry.accountId === accountId);
  if (!player) return null;
  if (!accept) {
    cancelMatch(state, match, accountId);
    return null;
  }
  player.accepted = true;
  if (match.players.every((entry) => entry.accepted)) {
    match.phase = "creating";
    return structuredClone(match);
  }
  return null;
}

export function pruneRankedState(state: RankedState, now = Date.now()): void {
  for (const size of [2, 3, 4] as const) {
    state.queues[String(size)] = (state.queues[String(size)] ?? []).filter(
      (entry) => now - entry.queuedAt < QUEUE_TTL_MS,
    );
  }
  for (const match of Object.values(state.matches)) {
    if (match.phase === "confirm" && now >= match.deadlineAt) {
      cancelMatch(state, match, null);
    }
  }
  const cutoff = now - 24 * 60 * 60_000;
  for (const [id, match] of Object.entries(state.matches)) {
    if ((match.phase === "cancelled" || match.phase === "matched") && match.createdAt < cutoff) {
      delete state.matches[id];
    }
  }
}

export function finishRankedMatch(state: RankedState, matchId: string, scores: Array<{ accountId: string; score: number }>): void {
  const match = state.matches[matchId];
  if (!match || match.phase !== "matched" || match.settled) return;
  const scored = scores.map((entry) => ({
    ...entry,
    rating: rankedRating(state, entry.accountId, match.size),
    mmr: rankedMmr(state, entry.accountId, match.size),
  }));
  for (const player of scored) {
    const opponents = scored.filter((other) => other.accountId !== player.accountId);
    const actual = opponents.reduce((sum, opponent) => {
      return sum + (player.score === opponent.score ? 0.5 : player.score > opponent.score ? 1 : 0);
    }, 0) / Math.max(1, opponents.length);
    const expected = opponents.reduce((sum, opponent) => {
      return sum + 1 / (1 + 10 ** ((opponent.mmr - player.mmr) / 400));
    }, 0) / Math.max(1, opponents.length);
    const mmrDelta = Math.round(32 * (actual - expected));
    const nextMmr = Math.max(0, player.mmr + mmrDelta);
    // Move public points toward MMR: stronger-than-rank players gain more and lose less;
    // weaker-than-rank players gain less and lose more. Keep the multiplier bounded.
    const convergence = Math.max(0.5, Math.min(1.5, 1 + (player.mmr - player.rating) / 400));
    const nextRating = Math.max(0, player.rating + Math.round(mmrDelta * convergence));
    const profile = state.profiles[player.accountId] ?? {
      name: match.players.find((entry) => entry.accountId === player.accountId)?.name ?? "ผู้เล่น",
      avatar: "🐣",
      ratings: {},
      mmr: {},
      played: {},
    };
    profile.ratings[String(match.size)] = nextRating;
    profile.mmr ??= {};
    profile.mmr[String(match.size)] = nextMmr;
    profile.played[String(match.size)] = (profile.played[String(match.size)] ?? 0) + 1;
    state.profiles[player.accountId] = profile;
  }
  match.settled = true;
}

export function rankedTier(rating: number): string {
  if (rating < 800) return "มือใหม่";
  if (rating < 1000) return "เริ่มพิมพ์ได้";
  if (rating < 1200) return "เกรียนคีย์บอร์ด";
  if (rating < 1400) return "นิ้วเทพ";
  if (rating < 1600) return "จอมยุทธ์คำศัพท์";
  if (rating < 1800) return "ปรมาจารย์นักพิมพ์";
  return "ตำนานคีย์บอร์ด";
}

function cancelMatch(state: RankedState, match: RankedMatch, declinedGuestId: string | null): void {
  match.phase = "cancelled";
  for (const player of match.players) {
    if (player.accountId === declinedGuestId || !player.accepted) continue;
    const queue = state.queues[String(player.size)] ?? [];
    if (!queue.some((entry) => entry.accountId === player.accountId)) {
      queue.push({
        accountId: player.accountId,
        name: player.name,
        avatar: player.avatar,
        size: player.size,
        queuedAt: player.queuedAt,
      });
      queue.sort((a, b) => a.queuedAt - b.queuedAt);
    }
    state.queues[String(player.size)] = queue;
  }
}
