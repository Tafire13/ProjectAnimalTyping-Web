import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { networkInterfaces } from "node:os";
import next from "next";
import { WebSocketServer, WebSocket } from "ws";
import { WORDS } from "./server/words.mjs";
import { getGameHub } from "./src/server/game/hub.ts";

const dev = process.env.NODE_ENV !== "production";
const hostname = process.env.HOST || "0.0.0.0";
const port = Number(process.env.PORT || 3000);

const MAX_PLAYERS = 4;
const COUNTDOWN_SECONDS = 5;
const WORLD_WIDTH = 1000;
const WORLD_HEIGHT = 600;
const SPAWN_BASE_MS = 1600;
const SPAWN_MIN_MS = 900;
const MAX_ANIMALS = 10;
const AVATARS = new Set(["🐣", "🦢", "🐷", "🦊", "🐼", "🐸"]);
const ANIMALS = ["tiny-chick", "honking-goose", "dainty-pig"];
const DURATIONS = new Set([60, 180, 300]);
const WORD_POOL = [...new Set(WORDS.filter((word) => /^[a-z]{3,8}$/.test(word)))];

/** @type {Map<string, Room>} */
const rooms = new Map();
/** @type {Map<import("ws").WebSocket, {roomCode: string, playerId: string}>} */
const socketContext = new Map();
let playerSequence = 0;

/**
 * @typedef {Object} Player
 * @property {string} id
 * @property {number} slot
 * @property {string} name
 * @property {string} avatar
 * @property {number} score
 * @property {number} streak
 * @property {number} bestStreak
 * @property {number} hits
 * @property {import("ws").WebSocket} ws
 * @property {number} lastTypeAt
 */

/**
 * @typedef {Object} Animal
 * @property {number} id
 * @property {string} word
 * @property {string} type
 * @property {-1 | 1} direction
 * @property {number} x
 * @property {number} y
 * @property {number} speed
 * @property {number} size
 */

/**
 * @typedef {Object} Room
 * @property {string} code
 * @property {string | null} hostId
 * @property {"lobby" | "starting" | "playing" | "ended"} phase
 * @property {number} duration
 * @property {number} timeLeft
 * @property {number} countdown
 * @property {number} round
 * @property {Map<string, Player>} players
 * @property {Map<number, Animal>} animals
 * @property {number} animalSeq
 * @property {number} startAt
 * @property {number} endAt
 * @property {number} lastSpawnAt
 * @property {number} lastTickAt
 * @property {number} createdAt
 */

const app = next({ dev, hostname, port });
const handle = app.getRequestHandler();

await app.prepare();

const server = createServer((req, res) => {
  handle(req, res).catch((error) => {
    console.error("Request handler error:", error);
    res.statusCode = 500;
    res.end("Internal server error");
  });
});

const wss = new WebSocketServer({ noServer: true, maxPayload: 8192 });

// With a custom server, ws must only claim its own path. Handling every
// upgrade (the default when passing `server` + `path`) aborts Next's dev HMR
// socket. Unmatched upgrades are left to Next's own upgrade listener.
server.on("upgrade", (req, socket, head) => {
  let pathname = "";
  try {
    pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  } catch {
    return;
  }
  if (pathname !== "/ws" && pathname !== "/api/ws") return;
  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit("connection", ws, req);
  });
});

wss.on("connection", (ws) => {
  getGameHub().attach(ws);
});

server.listen(port, hostname, () => {
  console.log("");
  console.log("  🐣 Animal Typing Web");
  console.log(`  Local:   http://localhost:${port}`);
  for (const address of getLanAddresses()) {
    console.log(`  Network: http://${address}:${port}`);
  }
  console.log("");
});

/* ------------------------------------------------------------------ */
/* Message handling                                                    */
/* ------------------------------------------------------------------ */

function handleMessage(ws, message) {
  switch (message.type) {
    case "create":
      handleCreate(ws, message);
      return;
    case "join":
      handleJoin(ws, message);
      return;
    case "leave":
      handleLeave(ws);
      return;
    case "profile":
      handleProfile(ws, message);
      return;
    case "duration":
      handleDuration(ws, message);
      return;
    case "start":
      handleStart(ws);
      return;
    case "type":
      handleType(ws, message);
      return;
    case "restart":
      handleRestart(ws);
      return;
    default:
      sendError(ws, "คำสั่งไม่ถูกต้อง");
  }
}

function handleCreate(ws, message) {
  if (socketContext.has(ws)) {
    sendError(ws, "คุณอยู่ในห้องแล้ว");
    return;
  }

  const room = createRoom();
  rooms.set(room.code, room);

  const player = addPlayer(ws, room, message, 1);
  room.hostId = player.id;
  socketContext.set(ws, { roomCode: room.code, playerId: player.id });

  send(ws, { type: "joined", selfId: player.id, room: publicRoom(room) });
  broadcastRoom(room);
  console.log(`[room ${room.code}] created by ${player.name}`);
}

function handleJoin(ws, message) {
  if (socketContext.has(ws)) {
    sendError(ws, "คุณอยู่ในห้องแล้ว");
    return;
  }

  const code = String(message.code ?? "").replace(/\D/g, "").slice(0, 4);
  const room = rooms.get(code);

  if (!room) {
    sendError(ws, "ไม่พบห้องนี้ ตรวจสอบรหัสห้องอีกครั้ง");
    return;
  }
  if (room.phase !== "lobby") {
    sendError(ws, "ห้องนี้เริ่มเกมแล้ว รอให้ Host เปิดรอบใหม่");
    return;
  }
  if (room.players.size >= MAX_PLAYERS) {
    sendError(ws, `ห้องเต็มแล้ว (รับสูงสุด ${MAX_PLAYERS} คน)`);
    return;
  }

  const player = addPlayer(ws, room, message);
  socketContext.set(ws, { roomCode: room.code, playerId: player.id });

  send(ws, { type: "joined", selfId: player.id, room: publicRoom(room) });
  broadcastRoom(room);
  broadcastEvent(room, {
    kind: "player-joined",
    playerId: player.id,
    name: player.name,
  });
  console.log(`[room ${room.code}] ${player.name} joined (${room.players.size}/${MAX_PLAYERS})`);
}

function handleLeave(ws) {
  detachSocket(ws, true);
  send(ws, { type: "left" });
}

function handleProfile(ws, message) {
  const context = getContext(ws);
  if (!context) return;

  const { room, player } = context;
  if (room.phase !== "lobby") {
    sendError(ws, "แก้ไขโปรไฟล์ได้เฉพาะในห้องรอเท่านั้น");
    return;
  }

  if (typeof message.name === "string") {
    player.name = cleanName(message.name, player.slot, player.name);
  }
  if (typeof message.avatar === "string") {
    player.avatar = cleanAvatar(message.avatar);
  }
  broadcastRoom(room);
}

function handleDuration(ws, message) {
  const context = getContext(ws);
  if (!context) return;

  const { room, player } = context;
  if (player.id !== room.hostId) {
    sendError(ws, "เฉพาะ Host เท่านั้นที่เลือกเวลาเกมได้");
    return;
  }
  if (room.phase !== "lobby") return;
  if (!DURATIONS.has(message.duration)) return;

  room.duration = message.duration;
  room.timeLeft = message.duration;
  broadcastRoom(room);
}

function handleStart(ws) {
  const context = getContext(ws);
  if (!context) return;

  const { room, player } = context;
  if (player.id !== room.hostId) {
    sendError(ws, "เฉพาะ Host เท่านั้นที่เริ่มเกมได้");
    return;
  }
  if (room.phase !== "lobby") {
    // A double click from the host is harmless.
    if (room.phase === "starting") return;
    sendError(ws, "เกมกำลังเริ่มหรือเริ่มไปแล้ว");
    return;
  }

  const now = Date.now();
  room.phase = "starting";
  room.countdown = COUNTDOWN_SECONDS;
  room.startAt = now + COUNTDOWN_SECONDS * 1000;
  room.endAt = 0;
  room.animals.clear();
  room.animalSeq = 0;
  room.round += 1;
  room.timeLeft = room.duration;
  room.lastSpawnAt = 0;
  room.lastTickAt = now;

  for (const roomPlayer of room.players.values()) {
    roomPlayer.score = 0;
    roomPlayer.streak = 0;
    roomPlayer.bestStreak = 0;
    roomPlayer.hits = 0;
  }

  broadcastRoom(room);
  broadcastEvent(room, {
    kind: "starting",
    countdown: COUNTDOWN_SECONDS,
    duration: room.duration,
  });
  console.log(`[room ${room.code}] starting ${room.duration}s round ${room.round}`);
}

function handleType(ws, message) {
  const context = getContext(ws);
  if (!context) return;

  const { room, player } = context;
  if (room.phase !== "playing") return;

  const now = Date.now();
  if (now - player.lastTypeAt < 30) return;
  player.lastTypeAt = now;

  const word = String(message.word ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z]/g, "")
    .slice(0, 24);

  if (!word) return;

  const animal = [...room.animals.values()].find((entry) => entry.word === word);
  if (!animal) {
    player.streak = 0;
    send(ws, { type: "feedback", ok: false, word });
    broadcastRoom(room);
    return;
  }

  room.animals.delete(animal.id);
  player.streak += 1;
  player.hits += 1;
  player.bestStreak = Math.max(player.bestStreak, player.streak);
  const points = 10 + Math.min(player.streak - 1, 5) * 2;
  player.score += points;

  broadcastEvent(room, {
    kind: "correct",
    playerId: player.id,
    playerName: player.name,
    word: animal.word,
    points,
    streak: player.streak,
    score: player.score,
  });
  broadcastRoom(room);
}

function handleRestart(ws) {
  const context = getContext(ws);
  if (!context) return;

  const { room, player } = context;
  if (player.id !== room.hostId) {
    sendError(ws, "เฉพาะ Host เท่านั้นที่เริ่มรอบใหม่ได้");
    return;
  }
  if (room.phase !== "ended") return;

  room.phase = "lobby";
  room.animals.clear();
  room.countdown = 0;
  room.timeLeft = room.duration;
  room.startAt = 0;
  room.endAt = 0;
  room.lastSpawnAt = 0;

  for (const roomPlayer of room.players.values()) {
    roomPlayer.score = 0;
    roomPlayer.streak = 0;
    roomPlayer.bestStreak = 0;
    roomPlayer.hits = 0;
  }

  broadcastRoom(room);
  broadcastEvent(room, { kind: "lobby" });
}

/* ------------------------------------------------------------------ */
/* Game loop                                                           */
/* ------------------------------------------------------------------ */

setInterval(() => {
  const now = Date.now();

  for (const room of rooms.values()) {
    if (room.phase === "starting") {
      room.countdown = Math.max(0, Math.ceil((room.startAt - now) / 1000));
      if (now >= room.startAt) {
        beginPlaying(room, now);
      } else {
        broadcastRoom(room);
      }
    } else if (room.phase === "playing") {
      updatePlayingRoom(room, now);
    }

    room.lastTickAt = now;
  }
}, 50);

function beginPlaying(room, now) {
  room.phase = "playing";
  room.countdown = 0;
  room.endAt = now + room.duration * 1000;
  room.timeLeft = room.duration;
  room.lastSpawnAt = now;
  room.lastTickAt = now;
  spawnAnimal(room, now, WORLD_WIDTH + 110, -1);
  spawnAnimal(room, now, -150, 1);
  spawnAnimal(room, now, WORLD_WIDTH + 220, -1);
  broadcastRoom(room);
  broadcastEvent(room, { kind: "playing", duration: room.duration });
  console.log(`[room ${room.code}] playing`);
}

function updatePlayingRoom(room, now) {
  const delta = Math.min(0.12, Math.max(0, (now - room.lastTickAt) / 1000));

  for (const animal of room.animals.values()) {
    animal.x += animal.direction * animal.speed * delta;
    if (
      (animal.direction < 0 && animal.x < -140) ||
      (animal.direction > 0 && animal.x > WORLD_WIDTH + 140)
    ) {
      room.animals.delete(animal.id);
    }
  }

  const totalMs = room.duration * 1000;
  const remainingMs = Math.max(0, room.endAt - now);
  const progress = Math.min(1, Math.max(0, (totalMs - remainingMs) / totalMs));
  const spawnEvery = SPAWN_BASE_MS - progress * (SPAWN_BASE_MS - SPAWN_MIN_MS);

  if (now - room.lastSpawnAt >= spawnEvery && room.animals.size < MAX_ANIMALS) {
    const direction = room.animalSeq % 2 === 1 ? 1 : -1;
    const startX = direction < 0 ? WORLD_WIDTH + 110 : -150;
    spawnAnimal(room, now, startX, direction);
    room.lastSpawnAt = now;
  }

  room.timeLeft = Math.max(0, Math.ceil(remainingMs / 1000));

  if (now >= room.endAt) {
    endGame(room);
    return;
  }

  broadcastRoom(room);
}

function spawnAnimal(room, now, startX = WORLD_WIDTH + 110, direction = -1) {
  const activeWords = new Set([...room.animals.values()].map((animal) => animal.word));
  let word = WORD_POOL[Math.floor(Math.random() * WORD_POOL.length)];
  for (let attempt = 0; attempt < 40 && activeWords.has(word); attempt += 1) {
    word = WORD_POOL[Math.floor(Math.random() * WORD_POOL.length)];
  }

  const elapsed = Math.max(0, room.duration * 1000 - Math.max(0, room.endAt - now));
  const progress = Math.min(1, elapsed / (room.duration * 1000));
  const type = ANIMALS[Math.floor(Math.random() * ANIMALS.length)];
  const speed = 48 + Math.random() * 26 + progress * 34;
  const y = 120 + Math.random() * (WORLD_HEIGHT - 250);
  const size = 68 + Math.round(Math.random() * 14);

  room.animalSeq += 1;
  room.animals.set(room.animalSeq, {
    id: room.animalSeq,
    word,
    type,
    direction,
    x: startX,
    y,
    speed,
    size,
  });
}

function endGame(room) {
  room.phase = "ended";
  room.timeLeft = 0;
  room.countdown = 0;
  room.animals.clear();

  broadcastRoom(room);
  broadcastEvent(room, { kind: "gameover" });
  console.log(`[room ${room.code}] ended`);
}

/* ------------------------------------------------------------------ */
/* Room helpers                                                        */
/* ------------------------------------------------------------------ */

function createRoom() {
  return {
    code: generateRoomCode(),
    hostId: null,
    phase: "lobby",
    duration: 60,
    timeLeft: 60,
    countdown: 0,
    round: 0,
    players: new Map(),
    animals: new Map(),
    animalSeq: 0,
    startAt: 0,
    endAt: 0,
    lastSpawnAt: 0,
    lastTickAt: Date.now(),
    createdAt: Date.now(),
  };
}

function generateRoomCode() {
  for (let attempt = 0; attempt < 100; attempt += 1) {
    const code = String(1000 + Math.floor(Math.random() * 9000));
    if (!rooms.has(code)) return code;
  }
  return String(Date.now()).slice(-4);
}

function addPlayer(ws, room, message, forcedSlot) {
  const usedSlots = new Set([...room.players.values()].map((player) => player.slot));
  let slot = forcedSlot ?? 1;
  if (!forcedSlot) {
    while (usedSlots.has(slot) && slot <= MAX_PLAYERS) slot += 1;
  }

  playerSequence += 1;
  const player = {
    id: `p_${playerSequence}_${randomUUID().slice(0, 6)}`,
    slot,
    name: cleanName(message.name, slot, `ผู้เล่น ${slot}`),
    avatar: cleanAvatar(message.avatar),
    score: 0,
    streak: 0,
    bestStreak: 0,
    hits: 0,
    ws,
    lastTypeAt: 0,
  };

  room.players.set(player.id, player);
  return player;
}

function detachSocket(ws, notify) {
  const context = socketContext.get(ws);
  if (!context) return;

  socketContext.delete(ws);
  const room = rooms.get(context.roomCode);
  if (!room) return;

  const player = room.players.get(context.playerId);
  if (!player) return;

  room.players.delete(context.playerId);
  const wasHost = room.hostId === context.playerId;

  if (wasHost) {
    const nextHost = [...room.players.values()].sort((a, b) => a.slot - b.slot)[0];
    room.hostId = nextHost ? nextHost.id : null;
  }

  if (room.players.size === 0) {
    rooms.delete(room.code);
    console.log(`[room ${room.code}] closed`);
    return;
  }

  if (notify) {
    broadcastEvent(room, {
      kind: "player-left",
      playerId: context.playerId,
      name: player.name,
    });
    if (wasHost) {
      broadcastEvent(room, { kind: "host-changed", hostId: room.hostId });
    }
  }
  broadcastRoom(room);
  console.log(`[room ${room.code}] ${player.name} left (${room.players.size}/${MAX_PLAYERS})`);
}

function getContext(ws) {
  const context = socketContext.get(ws);
  if (!context) {
    sendError(ws, "คุณยังไม่ได้อยู่ในห้อง");
    return null;
  }

  const room = rooms.get(context.roomCode);
  const player = room?.players.get(context.playerId);
  if (!room || !player) {
    socketContext.delete(ws);
    sendError(ws, "ไม่พบข้อมูลห้อง กรุณาเข้าใหม่");
    return null;
  }

  return { room, player };
}

function publicRoom(room) {
  return {
    code: room.code,
    hostId: room.hostId,
    phase: room.phase,
    duration: room.duration,
    timeLeft: room.timeLeft,
    countdown: room.countdown,
    round: room.round,
    maxPlayers: MAX_PLAYERS,
    players: [...room.players.values()]
      .sort((a, b) => a.slot - b.slot)
      .map((player) => ({
        id: player.id,
        slot: player.slot,
        name: player.name,
        avatar: player.avatar,
        score: player.score,
        streak: player.streak,
        bestStreak: player.bestStreak,
        hits: player.hits,
        isHost: player.id === room.hostId,
      })),
    animals: [...room.animals.values()].map((animal) => ({
      id: animal.id,
      word: animal.word,
      type: animal.type,
      direction: animal.direction,
      x: Math.round(animal.x),
      y: Math.round(animal.y),
      size: animal.size,
    })),
  };
}

function broadcastRoom(room) {
  const message = { type: "room", room: publicRoom(room) };
  for (const player of room.players.values()) {
    send(player.ws, message);
  }
}

function broadcastEvent(room, payload) {
  const message = { type: "event", ...payload };
  for (const player of room.players.values()) {
    send(player.ws, message);
  }
}

function send(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function sendError(ws, message) {
  send(ws, { type: "error", message });
}

function cleanName(value, slot, fallback = `ผู้เล่น ${slot}`) {
  const raw = String(value ?? "")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim();
  const name = [...raw].slice(0, 16).join("").trim();
  return name || fallback;
}

function cleanAvatar(value) {
  const avatar = String(value ?? "");
  return AVATARS.has(avatar) ? avatar : "🐣";
}

function getLanAddresses() {
  const addresses = [];
  for (const interfaces of Object.values(networkInterfaces())) {
    for (const entry of interfaces ?? []) {
      if (entry.family === "IPv4" && !entry.internal) {
        addresses.push(entry.address);
      }
    }
  }
  return [...new Set(addresses)];
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    clearInterval(heartbeat);
    wss.close();
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 1500).unref();
  });
}
