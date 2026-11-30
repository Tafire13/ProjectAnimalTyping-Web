import { NeonStore } from "../src/server/game/neon-store";
import { createPlayer, createRoom } from "../src/server/game/model";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) {
  console.error("DATABASE_URL is required");
  process.exit(1);
}

const store = new NeonStore(connectionString);
const code = String(1000 + Math.floor(Math.random() * 9000));
const concurrentCode = String(1000 + Math.floor(Math.random() * 9000));

function check(name: string, ok: boolean, detail = ""): void {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) process.exitCode = 1;
}

try {
  const player = createPlayer({ name: "Neon Test" }, 1);
  const room = createRoom(code, player);

  check("store is shared", store.shared);
  check("create room", await store.createRoom(room));
  check("duplicate code rejected", !(await store.createRoom(room)));

  const loaded = await store.getRoom(code);
  check("load room", loaded?.code === code && loaded?.players.length === 1);

  const mutation = await store.mutateRoom(code, (current) => {
    current.players[0].score += 10;
    return { value: current.players[0].score };
  });
  check("mutate room", mutation.ok && mutation.value === 10);

  const after = await store.getRoom(code);
  check("mutation persisted", after?.players[0].score === 10);

  const concurrentRoom = createRoom(
    concurrentCode,
    createPlayer({ name: "Concurrent" }, 1),
  );
  await store.createRoom(concurrentRoom);

  const results = await Promise.all(
    Array.from({ length: 10 }, () =>
      store.mutateRoom(concurrentCode, async (current) => {
        const next = current.players[0].score + 1;
        await new Promise((resolve) => setTimeout(resolve, 20));
        current.players[0].score = next;
        return { value: next };
      }),
    ),
  );
  const concurrent = await store.getRoom(concurrentCode);
  check(
    "concurrent mutations all succeed",
    results.every((result) => result.ok),
  );
  check(
    "concurrent mutations are not lost",
    concurrent?.players[0].score === 10,
    `score=${concurrent?.players[0].score ?? "missing"}`,
  );

  const token = "test-session-token";
  await store.saveSession(token, { roomCode: code, playerId: player.id });
  const session = await store.getSession(token);
  check(
    "session round trip",
    session?.roomCode === code && session?.playerId === player.id,
  );
  await store.deleteSession(token);
  check("session deleted", (await store.getSession(token)) === null);
} finally {
  await store.deleteRoom(code).catch(() => undefined);
  await store.deleteRoom(concurrentCode).catch(() => undefined);
  check("rooms deleted", (await store.getRoom(code)) === null);
}

if (process.exitCode) {
  console.error("Neon store checks failed");
} else {
  console.log("All Neon store checks passed");
}
