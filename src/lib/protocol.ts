export const AVATARS = ["🐣", "🦢", "🐷", "🦊", "🐼", "🐸"] as const;
export type Avatar = (typeof AVATARS)[number];

export const ANIMAL_LABELS = {
  "tiny-chick": "ลูกเจี๊ยบ",
  "honking-goose": "ห่านจอมโวย",
  "dainty-pig": "หมูน้อย",
} as const;

export type AnimalType = keyof typeof ANIMAL_LABELS;

export type Phase = "lobby" | "starting" | "playing" | "ended";
export type RankedSize = 2 | 3 | 4;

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

export interface RankedLeaderboardEntry {
  name: string;
  avatar: string;
  rating: number;
  played: number;
}

export interface AuthUser {
  id: string;
  displayName: string;
}

export interface PlayerState {
  id: string;
  slot: number;
  name: string;
  avatar: string;
  score: number;
  streak: number;
  bestStreak: number;
  hits: number;
  isHost: boolean;
}

export interface AnimalState {
  id: number;
  word: string;
  type: AnimalType;
  /** -1 moves toward the left; 1 moves toward the right. */
  direction: -1 | 1;
  x: number;
  y: number;
  size: number;
}

export interface RoomState {
  code: string;
  hostId: string | null;
  phase: Phase;
  duration: number;
  timeLeft: number;
  countdown: number;
  round: number;
  maxPlayers: number;
  players: PlayerState[];
  animals: AnimalState[];
}

export type GameEvent =
  | { kind: "starting"; countdown: number; duration: number }
  | { kind: "playing"; duration: number }
  | {
      kind: "correct";
      playerId: string;
      playerName: string;
      word: string;
      points: number;
      streak: number;
      score: number;
    }
  | { kind: "gameover" }
  | { kind: "player-joined"; playerId: string; name: string }
  | { kind: "player-left"; playerId: string; name: string }
  | { kind: "host-changed"; hostId: string | null }
  | { kind: "lobby" };

export type EventEnvelope = GameEvent & { nonce: number };

export type ServerMessage =
  | { type: "hello"; serverTime: number; shared?: boolean }
  | {
      type: "joined";
      selfId: string;
      room: RoomState;
      token?: string;
      resumed?: boolean;
    }
  | { type: "room"; room: RoomState }
  | ({ type: "event" } & GameEvent)
  | { type: "feedback"; ok: boolean; word?: string }
  | { type: "error"; message: string }
  | { type: "resume-failed"; message: string }
  | { type: "ranked-status"; status: RankedStatus }
  | {
      type: "ranked-leaderboard";
      size: RankedSize;
      entries: RankedLeaderboardEntry[];
      self: { rating: number; played: number; tier: string };
    }
  | { type: "auth-success"; token: string; user: AuthUser }
  | { type: "auth-state"; user: AuthUser | null }
  | { type: "auth-error"; message: string }
  | { type: "left" };

export type ClientMessage =
  | { type: "create"; name?: string; avatar?: string }
  | { type: "join"; code: string; name?: string; avatar?: string }
  | { type: "resume"; token: string }
  | { type: "leave" }
  | { type: "profile"; name?: string; avatar?: string }
  | { type: "duration"; duration: number }
  | { type: "start" }
  | { type: "type"; word: string }
  | { type: "restart" }
  | { type: "ranked-search"; size: RankedSize; avatar: string }
  | { type: "ranked-cancel" }
  | { type: "ranked-status" }
  | { type: "ranked-confirm"; matchId: string; accept: boolean }
  | { type: "ranked-leaderboard"; size: RankedSize }
  | { type: "auth-register"; displayName: string; password: string }
  | { type: "auth-login"; displayName: string; password: string }
  | { type: "auth-rename"; displayName: string }
  | { type: "auth-resume"; token: string }
  | { type: "auth-logout" };

export interface Profile {
  name: string;
  avatar: string;
}

export const DURATIONS = [60, 180, 300] as const;

export function formatTime(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const minutes = Math.floor(safe / 60);
  const rest = safe % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export function durationLabel(seconds: number): string {
  if (seconds === 60) return "1 นาที";
  if (seconds === 180) return "3 นาที";
  if (seconds === 300) return "5 นาที";
  return `${Math.round(seconds / 60)} นาที`;
}

export function phaseLabel(phase: Phase): string {
  switch (phase) {
    case "lobby":
      return "ห้องรอ";
    case "starting":
      return "กำลังเริ่มเกม";
    case "playing":
      return "กำลังเล่น";
    case "ended":
      return "จบเกม";
  }
}
