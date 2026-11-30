// Smoke test for the Animal Typing WebSocket server.
// Usage: node scripts/ws-smoke.mjs [ws://localhost:3100/ws]
import { WebSocket } from "ws";

const url = process.argv[2] ?? "ws://localhost:3000/api/ws";
const results = [];

function check(name, condition, detail = "") {
  results.push({ name, ok: Boolean(condition), detail });
  console.log(`${condition ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

class Client {
  constructor(label) {
    this.label = label;
    this.messages = [];
    this.waiters = [];
    this.events = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(url);
      this.ws.on("message", (raw) => {
        let message;
        try {
          message = JSON.parse(raw.toString());
        } catch {
          return;
        }
        this.messages.push(message);
        if (message.type === "event") this.events.push(message);
        for (const waiter of [...this.waiters]) {
          if (waiter.match(message)) {
            this.waiters.splice(this.waiters.indexOf(waiter), 1);
            waiter.resolve(message);
          }
        }
      });
      this.ws.on("open", resolve);
      this.ws.on("error", reject);
    });
  }

  send(message) {
    this.ws.send(JSON.stringify(message));
  }

  waitFor(match, timeoutMs = 8000) {
    const existing = this.messages.find(match);
    if (existing) return Promise.resolve(existing);
    return new Promise((resolve, reject) => {
      const waiter = { match, resolve };
      this.waiters.push(waiter);
      setTimeout(() => {
        const index = this.waiters.indexOf(waiter);
        if (index >= 0) this.waiters.splice(index, 1);
        reject(new Error(`${this.label}: timed out waiting for message`));
      }, timeoutMs);
    });
  }

  clearMessages() {
    this.messages.length = 0;
    this.events.length = 0;
  }

  close() {
    this.ws?.close();
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const a = new Client("A");
const b = new Client("B");
const c = new Client("C");
const d = new Client("D");
const e = new Client("E");

try {
  await Promise.all([a.connect(), b.connect(), c.connect(), d.connect(), e.connect()]);
  await Promise.all([
    a.waitFor((m) => m.type === "hello"),
    b.waitFor((m) => m.type === "hello"),
    c.waitFor((m) => m.type === "hello"),
    d.waitFor((m) => m.type === "hello"),
    e.waitFor((m) => m.type === "hello"),
  ]);

  a.send({ type: "create", name: "Host A", avatar: "🐣" });
  const joinedA = await a.waitFor((m) => m.type === "joined");
  const code = joinedA.room.code;
  const aId = joinedA.selfId;
  check("create room returns 4-digit code", /^\d{4}$/.test(code), code);

  b.send({ type: "join", code, name: "Guest B", avatar: "🦊" });
  const joinedB = await b.waitFor((m) => m.type === "joined");
  const bId = joinedB.selfId;
  check("guest joins lobby", joinedB.room.players.length === 2);

  c.send({ type: "join", code, name: "Guest C", avatar: "🐷" });
  d.send({ type: "join", code, name: "Guest D", avatar: "🐼" });
  await Promise.all([
    c.waitFor((m) => m.type === "joined"),
    d.waitFor((m) => m.type === "joined"),
  ]);
  const joinedD = await d.waitFor(
    (m) => m.type === "room" && m.room.players.length === 4,
    3000,
  );
  check("room supports four players", joinedD.room.players.length === 4);

  e.send({ type: "join", code, name: "Guest E", avatar: "🐸" });
  const fullDenied = await e.waitFor(
    (m) => m.type === "error" && m.message.includes("เต็ม"),
    3000,
  );
  check("fifth player rejected", fullDenied.message.includes("เต็ม"), fullDenied.message);

  // Non-host cannot start.
  b.send({ type: "start" });
  const denied = await b.waitFor((m) => m.type === "error", 3000);
  check("non-host start rejected", denied.message.includes("Host"), denied.message);

  // Host starts; a double start is ignored.
  a.send({ type: "start" });
  a.send({ type: "start" });
  const starting = await a.waitFor((m) => m.type === "event" && m.kind === "starting");
  check("host start enters countdown", starting.countdown === 5);

  // Joining after the game has started is rejected.
  e.send({ type: "join", code, name: "Late E", avatar: "🐸" });
  const lateDenied = await e.waitFor(
    (m) => m.type === "error" && m.message.includes("เริ่มเกม"),
    3000,
  );
  check("late join rejected", lateDenied.message.includes("เริ่มเกม"), lateDenied.message);

  // Countdown ticks down and the game begins.
  await a.waitFor((m) => m.type === "event" && m.kind === "playing", 9000);
  const playingRoom = await a.waitFor(
    (m) => m.type === "room" && m.room.phase === "playing" && m.room.animals.length > 0,
    4000,
  );
  check("playing starts with animals", playingRoom.room.animals.length >= 3);
  check(
    "some animals are visible immediately",
    playingRoom.room.animals.some((animal) => animal.x < 1000),
    playingRoom.room.animals.map((animal) => animal.x).join(", "),
  );

  // Both clients see the same authoritative animal list.
  const roomB = await b.waitFor(
    (m) => m.type === "room" && m.room.phase === "playing" && m.room.animals.length > 0,
    4000,
  );
  const animalA = playingRoom.room.animals[0];
  const animalB = roomB.room.animals.find((animal) => animal.id === animalA.id);
  check(
    "animal state synced across clients",
    animalB &&
      animalB.word === animalA.word &&
      Math.abs(animalB.x - animalA.x) <= 12,
    `${animalA.word} @ ${animalA.x} vs ${animalB?.x ?? "missing"}`,
  );

  // Race for the same word: exactly one player wins it.
  a.clearMessages();
  b.clearMessages();
  const word = animalA.word;
  a.send({ type: "type", word });
  b.send({ type: "type", word });
  await sleep(700);
  const correctEvents = [
    ...a.events.filter((m) => m.kind === "correct"),
    ...b.events.filter((m) => m.kind === "correct"),
  ].filter((m) => m.word === word);
  const correctFromA = a.events.find((m) => m.kind === "correct" && m.word === word);
  const correctFromB = b.events.find((m) => m.kind === "correct" && m.word === word);
  const winners = new Set(
    [correctFromA, correctFromB].filter(Boolean).map((event) => event.playerId),
  );
  check(
    "same word awarded to exactly one player",
    correctEvents.length > 0 && winners.size === 1,
    `winners: ${[...winners].join(", ") || "none"}`,
  );
  const loser = winners.has(aId) ? b : a;
  const loserFeedback = loser.messages.find(
    (m) => m.type === "feedback" && m.ok === false && m.word === word,
  );
  check("loser receives miss feedback", Boolean(loserFeedback));

  // Scores are broadcast identically.
  const finalA = await a.waitFor(
    (m) => m.type === "room" && m.room.players.some((p) => p.score > 0),
    3000,
  );
  const finalB = await b.waitFor(
    (m) => m.type === "room" && m.room.players.some((p) => p.score > 0),
    3000,
  );
  check(
    "scores synced across clients",
    JSON.stringify(finalA.room.players.map((p) => p.score)) ===
      JSON.stringify(finalB.room.players.map((p) => p.score)),
    finalA.room.players.map((p) => `${p.name}:${p.score}`).join(", "),
  );

  // Host transfer when the host leaves.
  a.send({ type: "leave" });
  const hostChanged = await b.waitFor(
    (m) => m.type === "event" && m.kind === "host-changed",
    4000,
  );
  const roomAfterLeave = await b.waitFor(
    (m) => m.type === "room" && m.room.hostId === bId,
    4000,
  );
  check(
    "host transfers to remaining player",
    hostChanged.hostId === bId && roomAfterLeave.room.players.length === 3,
    `players left: ${roomAfterLeave.room.players.length}`,
  );

  b.send({ type: "leave" });
  c.send({ type: "leave" });
  d.send({ type: "leave" });
  await sleep(300);
} catch (error) {
  check("smoke test completed", false, error.message);
} finally {
  a.close();
  b.close();
  c.close();
  d.close();
  e.close();
}

const failed = results.filter((result) => !result.ok);
console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
process.exit(failed.length === 0 ? 0 : 1);
