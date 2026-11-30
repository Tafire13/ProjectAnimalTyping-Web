import { randomInt, randomUUID } from "node:crypto";
import type {
  AnimalState,
  AnimalType,
  GameEvent,
  Phase,
  PlayerState,
  RoomState,
} from "@/lib/protocol";
import { WORDS } from "./words";

export const MAX_PLAYERS = 4;
export const COUNTDOWN_SECONDS = 5;
export const WORLD_WIDTH = 1000;
export const WORLD_HEIGHT = 600;
export const SPAWN_BASE_MS = 1600;
export const SPAWN_MIN_MS = 900;
export const MAX_ANIMALS = 10;
export const ROOM_TTL_SECONDS = 6 * 60 * 60;
export const SESSION_TTL_SECONDS = 6 * 60 * 60;

export const AVATARS = new Set(["🐣", "🦢", "🐷", "🦊", "🐼", "🐸"]);
export const ANIMAL_TYPES: AnimalType[] = [
  "tiny-chick",
  "honking-goose",
  "dainty-pig",
];
export const DURATIONS = new Set([60, 180, 300]);
export const WORD_POOL = [
  ...new Set(WORDS.filter((word) => /^[a-z]{3,8}$/.test(word))),
];

export interface PlayerRecord {
  id: string;
  rankedAccountId?: string;
  slot: number;
  name: string;
  avatar: string;
  score: number;
  streak: number;
  bestStreak: number;
  hits: number;
  token: string;
  connectionId: string;
  connected: boolean;
  disconnectedAt: number;
  lastTypeAt: number;
}

export interface AnimalSpec {
  id: number;
  word: string;
  type: AnimalType;
  direction: -1 | 1;
  spawnAt: number;
  x0: number;
  y: number;
  speed: number;
  size: number;
}

export interface RoomEvent {
  seq: number;
  event: GameEvent;
}

export interface RoomRecord {
  code: string;
  hostId: string | null;
  /** "lobby" until a round is started; a started round is driven by wall clock. */
  phase: "lobby" | "round";
  duration: number;
  round: number;
  startAt: number;
  endAt: number;
  createdAt: number;
  updatedAt: number;
  players: PlayerRecord[];
  animals: AnimalSpec[];
  caught: number[];
  eventSeq: number;
  events: RoomEvent[];
  rankedMatchId?: string;
  rankedSize?: 2 | 3 | 4;
}

export interface SessionRecord {
  roomCode: string;
  playerId: string;
}

export function effectivePhase(room: RoomRecord, now: number): Phase {
  if (room.phase === "lobby") return "lobby";
  if (now < room.startAt) return "starting";
  if (now < room.endAt) return "playing";
  return "ended";
}

export function createPlayer(
  message: { name?: unknown; avatar?: unknown },
  slot: number,
): PlayerRecord {
  return {
    id: `p_${randomUUID().slice(0, 8)}`,
    slot,
    name: cleanName(message.name, slot),
    avatar: cleanAvatar(message.avatar),
    score: 0,
    streak: 0,
    bestStreak: 0,
    hits: 0,
    token: randomUUID(),
    connectionId: randomUUID(),
    connected: true,
    disconnectedAt: 0,
    lastTypeAt: 0,
  };
}

export function createRoom(code: string, player: PlayerRecord): RoomRecord {
  const now = Date.now();
  return {
    code,
    hostId: player.id,
    phase: "lobby",
    duration: 60,
    round: 0,
    startAt: 0,
    endAt: 0,
    createdAt: now,
    updatedAt: now,
    players: [player],
    animals: [],
    caught: [],
    eventSeq: 0,
    events: [],
  };
}

export function generateRoomCode(): string {
  return String(randomInt(1000, 10000));
}

export function resetScores(room: RoomRecord): void {
  for (const player of room.players) {
    player.score = 0;
    player.streak = 0;
    player.bestStreak = 0;
    player.hits = 0;
    player.lastTypeAt = 0;
  }
}

export function startRound(room: RoomRecord, now: number): void {
  room.phase = "round";
  room.round += 1;
  room.startAt = now + COUNTDOWN_SECONDS * 1000;
  room.endAt = room.startAt + room.duration * 1000;
  room.caught = [];
  resetScores(room);

  const seed = randomInt(1, 2_147_483_647);
  room.animals = buildSchedule(
    room.startAt,
    room.duration,
    seed,
  );
}

export function returnToLobby(room: RoomRecord): void {
  room.phase = "lobby";
  room.startAt = 0;
  room.endAt = 0;
  room.animals = [];
  room.caught = [];
  resetScores(room);
}

export function pushEvent(room: RoomRecord, event: GameEvent): number {
  room.eventSeq += 1;
  room.events.push({ seq: room.eventSeq, event });
  if (room.events.length > 40) {
    room.events.splice(0, room.events.length - 40);
  }
  return room.eventSeq;
}

export function nextHostId(room: RoomRecord): string | null {
  const next = [...room.players].sort((a, b) => a.slot - b.slot)[0];
  return next ? next.id : null;
}

export function findActiveAnimal(
  room: RoomRecord,
  word: string,
  now: number,
): AnimalSpec | null {
  const caught = new Set(room.caught);
  for (const animal of room.animals) {
    if (animal.word !== word) continue;
    if (caught.has(animal.id)) continue;
    if (!isAnimalActive(animal, now)) continue;
    return animal;
  }
  return null;
}

export function publicRoom(room: RoomRecord, now: number): RoomState {
  const phase = effectivePhase(room, now);
  const timeLeft =
    phase === "playing"
      ? Math.max(0, Math.ceil((room.endAt - now) / 1000))
      : phase === "ended"
        ? 0
        : room.duration;
  const countdown =
    phase === "starting"
      ? Math.max(0, Math.ceil((room.startAt - now) / 1000))
      : 0;

  const animals: AnimalState[] =
    phase === "playing" ? visibleAnimals(room, now) : [];

  return {
    code: room.code,
    hostId: room.hostId,
    phase,
    duration: room.duration,
    timeLeft,
    countdown,
    round: room.round,
    maxPlayers: MAX_PLAYERS,
    players: [...room.players]
      .sort((a, b) => a.slot - b.slot)
      .map(
        (player): PlayerState => ({
          id: player.id,
          slot: player.slot,
          name: player.name,
          avatar: player.avatar,
          score: player.score,
          streak: player.streak,
          bestStreak: player.bestStreak,
          hits: player.hits,
          isHost: player.id === room.hostId,
        }),
      ),
    animals,
  };
}

export function cleanName(
  value: unknown,
  slot: number,
  fallback = `ผู้เล่น ${slot}`,
): string {
  const raw = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  const name = [...raw].slice(0, 16).join("").trim();
  return name || fallback;
}

export function cleanAvatar(value: unknown): string {
  const avatar = String(value ?? "");
  return AVATARS.has(avatar) ? avatar : "🐣";
}

export function cleanWord(value: unknown): string {
  return String(value ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .slice(0, 24);
}

function visibleAnimals(room: RoomRecord, now: number): AnimalState[] {
  const caught = new Set(room.caught);
  const animals: AnimalState[] = [];
  for (const animal of room.animals) {
    if (caught.has(animal.id)) continue;
    if (!isAnimalActive(animal, now)) continue;
    const direction = animal.direction ?? -1;
    const x = Math.round(xAt(animal, now));
    const enteringFromLeft = direction > 0;
    if (enteringFromLeft ? x + animal.size <= 0 : x >= WORLD_WIDTH) continue;
    animals.push({
      id: animal.id,
      word: animal.word,
      type: animal.type,
      direction,
      x,
      y: Math.round(animal.y),
      size: animal.size,
    });
  }
  return animals;
}

function isAnimalActive(animal: AnimalSpec, now: number): boolean {
  if (animal.spawnAt > now) return false;
  const x = xAt(animal, now);
  const direction = animal.direction ?? -1;
  return direction < 0 ? x >= -140 : x <= WORLD_WIDTH + 140;
}

function xAt(animal: AnimalSpec, now: number): number {
  return (
    animal.x0 +
    (animal.direction ?? -1) *
      animal.speed *
      ((now - animal.spawnAt) / 1000)
  );
}

function buildSchedule(
  startAt: number,
  duration: number,
  seed: number,
): AnimalSpec[] {
  const random = mulberry32(seed);
  const specs: AnimalSpec[] = [];
  const totalMs = duration * 1000;

  const progressAt = (time: number) =>
    Math.min(1, Math.max(0, (time - startAt) / totalMs));

  const activeCountAt = (time: number) =>
    specs.filter((spec) => isAnimalActive(spec, time)).length;

  const spawnEvery = (time: number) =>
    SPAWN_BASE_MS - progressAt(time) * (SPAWN_BASE_MS - SPAWN_MIN_MS);

  const makeSpec = (
    spawnAt: number,
    direction: -1 | 1,
    x0: number,
  ): AnimalSpec => {
    const progress = progressAt(spawnAt);
    const type = ANIMAL_TYPES[Math.floor(random() * ANIMAL_TYPES.length)];
    const speed = 48 + random() * 26 + progress * 34;
    const y = 120 + random() * (WORLD_HEIGHT - 250);
    const size = 68 + Math.round(random() * 14);

    const activeWords = new Set(
      specs
        .filter((spec) => isAnimalActive(spec, spawnAt))
        .map((spec) => spec.word),
    );
    let word = WORD_POOL[Math.floor(random() * WORD_POOL.length)];
    for (let attempt = 0; attempt < 40 && activeWords.has(word); attempt += 1) {
      word = WORD_POOL[Math.floor(random() * WORD_POOL.length)];
    }

    return {
      id: specs.length + 1,
      word,
      type,
      direction,
      spawnAt,
      x0,
      y,
      speed,
      size,
    };
  };

  specs.push(makeSpec(startAt, -1, WORLD_WIDTH + 110));
  specs.push(makeSpec(startAt + 350, 1, -150));
  specs.push(makeSpec(startAt + 700, -1, WORLD_WIDTH + 220));

  let nextDirection: -1 | 1 = 1;
  let nextSpawnAt = startAt + SPAWN_BASE_MS;
  while (nextSpawnAt < startAt + totalMs) {
    if (activeCountAt(nextSpawnAt) < MAX_ANIMALS) {
      const x0 = nextDirection < 0 ? WORLD_WIDTH + 110 : -150;
      specs.push(makeSpec(nextSpawnAt, nextDirection, x0));
      nextDirection = nextDirection < 0 ? 1 : -1;
      nextSpawnAt += spawnEvery(nextSpawnAt);
    } else {
      // The arena is full. Wait for an animal to swim off-screen before
      // scheduling the next one, matching the live server's behaviour.
      nextSpawnAt += 100;
    }
  }

  return specs;
}

function mulberry32(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value |= 0;
    value = (value + 0x6d2b79f5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
