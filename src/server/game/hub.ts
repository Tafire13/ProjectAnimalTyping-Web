import { randomBytes, randomUUID } from "node:crypto";
import { WebSocket, type RawData } from "ws";
import type {
  ClientMessage,
  AuthUser,
  GameEvent,
  Phase,
  RankedSize,
  ServerMessage,
} from "@/lib/protocol";
import {
  AUTH_STATE_KEY,
  addAuthSession,
  cleanDisplayName,
  createAccount,
  derivePasswordHash,
  emptyAuthState,
  hashAuthToken,
  makeAuthToken,
  removeAuthSession,
  resolveAuthSession,
  validPassword,
  verifyPassword,
  type AuthAccount,
  type AuthState,
} from "./auth";
import {
  RANKED_STATE_KEY,
  acceptRankedMatch,
  canCreateRankedMatch,
  cancelRankedSearch,
  emptyRankedState,
  finishRankedMatch,
  pruneRankedState,
  rankedStatus,
  rankedTier,
  startRankedSearch,
  tryCreateRankedMatch,
  type RankedMatch,
  type RankedState,
} from "./ranked";
import {
  COUNTDOWN_SECONDS,
  DURATIONS,
  MAX_PLAYERS,
  cleanAvatar,
  cleanName,
  cleanWord,
  createPlayer,
  createRoom,
  effectivePhase,
  findActiveAnimal,
  generateRoomCode,
  nextHostId,
  publicRoom,
  pushEvent,
  returnToLobby,
  startRound,
  type PlayerRecord,
  type RoomRecord,
  type SessionRecord,
} from "./model";
import { getGameStateStore } from "./state";
import type { GameStateStore, MutationResult } from "./store";

const DISCONNECT_GRACE_MS = 25_000;
// Room movement is derived from wall-clock time, so cross-instance polling only
// needs to carry score/events. A 300ms cadence cuts shared-store reads while
// keeping remote score updates responsive.
const POLL_ACTIVE_MS = 300;
const POLL_IDLE_MS = 1_500;

interface SocketMeta {
  roomCode: string | null;
  playerId: string | null;
  connectionId: string | null;
  token: string | null;
  accountId: string | null;
  authToken: string | null;
  lastTypeReceivedAt: number;
}

interface RoomCache {
  room: RoomRecord;
  lastEventSeq: number;
  lastPhase: Phase;
  nextPollAt: number;
}

export class GameHub {
  private readonly store: GameStateStore = getGameStateStore();
  private readonly sockets = new Map<WebSocket, SocketMeta>();
  private readonly alive = new Map<WebSocket, boolean>();
  private readonly rooms = new Map<string, RoomCache>();
  private readonly rankedSettlements = new Set<string>();
  private readonly authAttempts = new Map<WebSocket, { since: number; count: number }>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private heartbeat: ReturnType<typeof setInterval> | null = null;
  private polling = false;
  private lastSocketAt = Date.now();

  attach(ws: WebSocket): void {
    if (this.sockets.has(ws)) return;
    this.sockets.set(ws, {
      roomCode: null,
      playerId: null,
      connectionId: null,
      token: null,
      accountId: null,
      authToken: null,
      lastTypeReceivedAt: 0,
    });
    this.alive.set(ws, true);
    this.lastSocketAt = Date.now();
    this.ensureTimers();

    this.send(ws, {
      type: "hello",
      serverTime: Date.now(),
      shared: this.store.shared,
    });

    ws.on("pong", () => {
      this.alive.set(ws, true);
    });

    ws.on("message", (raw) => {
      this.alive.set(ws, true);
      void this.onMessage(ws, raw).catch((error) => {
        console.error("[animal-typing] message handling failed", error);
        this.sendError(ws, "เกิดข้อผิดพลาดในเซิร์ฟเวอร์ ลองอีกครั้ง");
      });
    });

    ws.on("close", () => {
      void this.onClose(ws);
    });

    ws.on("error", () => {
      void this.onClose(ws);
    });
  }

  private async onMessage(ws: WebSocket, raw: RawData): Promise<void> {
    const text = rawToString(raw);
    if (text.length > 8192) return;

    let message: ClientMessage;
    try {
      message = JSON.parse(text) as ClientMessage;
    } catch {
      return;
    }
    if (!message || typeof message !== "object" || typeof message.type !== "string") {
      return;
    }

    switch (message.type) {
      case "create":
        await this.handleCreate(ws, message);
        return;
      case "join":
        await this.handleJoin(ws, message);
        return;
      case "resume":
        await this.handleResume(ws, message);
        return;
      case "leave":
        await this.handleLeave(ws);
        return;
      case "profile":
        await this.handleProfile(ws, message);
        return;
      case "duration":
        await this.handleDuration(ws, message);
        return;
      case "start":
        await this.handleStart(ws);
        return;
      case "type":
        await this.handleType(ws, message);
        return;
      case "restart":
        await this.handleRestart(ws);
        return;
      case "ranked-search":
        await this.handleRankedSearch(ws, message);
        return;
      case "ranked-cancel":
        await this.handleRankedCancel(ws);
        return;
      case "ranked-status":
        await this.handleRankedStatus(ws);
        return;
      case "ranked-confirm":
        await this.handleRankedConfirm(ws, message);
        return;
      case "ranked-leaderboard":
        await this.handleRankedLeaderboard(ws, message.size);
        return;
      case "auth-register":
        await this.handleAuthRegister(ws, message);
        return;
      case "auth-login":
        await this.handleAuthLogin(ws, message);
        return;
      case "auth-rename":
        await this.handleAuthRename(ws, message.displayName);
        return;
      case "auth-resume":
        await this.handleAuthResume(ws, message.token);
        return;
      case "auth-logout":
        await this.handleAuthLogout(ws);
        return;
      default:
        this.sendError(ws, "คำสั่งไม่ถูกต้อง");
    }
  }

  private async handleAuthRegister(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "auth-register" }>,
  ): Promise<void> {
    if (!this.allowAuthAttempt(ws)) return;
    if (this.sockets.get(ws)?.accountId) {
      this.send(ws, { type: "auth-error", message: "ออกจากระบบก่อนสมัครบัญชีอื่น" });
      return;
    }
    const clean = cleanDisplayName(message.displayName);
    if (!clean) {
      this.send(ws, { type: "auth-error", message: "ชื่อที่แสดงต้องมี 2–16 ตัวอักษร" });
      return;
    }
    if (!validPassword(message.password)) {
      this.send(ws, { type: "auth-error", message: "รหัสผ่านต้องมี 8–128 ตัวอักษร" });
      return;
    }
    try {
      const salt = randomBytes(16).toString("hex");
      const passwordHash = (await derivePasswordHash(message.password, salt)).toString("hex");
      const account = createAccount(clean.displayName, clean.normalizedName, salt, passwordHash);
      const token = makeAuthToken();
      let created = false;
      await this.store.mutateShared<AuthState>(AUTH_STATE_KEY, emptyAuthState(), (state) => {
        created = false;
        if (Object.values(state.accounts).some((entry) => entry.normalizedName === clean.normalizedName)) {
          return state;
        }
        state.accounts[account.id] = account;
        addAuthSession(state, account.id, token);
        created = true;
        return state;
      });
      if (!created) {
        this.send(ws, { type: "auth-error", message: "ชื่อนี้มีคนใช้แล้ว กรุณาเลือกชื่ออื่น" });
        return;
      }
      this.setAuthenticatedUser(ws, account, token);
      this.send(ws, { type: "auth-success", token, user: publicAuthUser(account) });
    } catch (error) {
      console.error("[animal-typing] account registration failed", error);
      this.send(ws, { type: "auth-error", message: "สมัครบัญชีไม่สำเร็จ กรุณาลองอีกครั้ง" });
    }
  }

  private async handleAuthLogin(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "auth-login" }>,
  ): Promise<void> {
    if (!this.allowAuthAttempt(ws)) return;
    if (this.sockets.get(ws)?.accountId) {
      this.send(ws, { type: "auth-error", message: "ออกจากระบบก่อนเปลี่ยนบัญชี" });
      return;
    }
    const clean = cleanDisplayName(message.displayName);
    if (!clean || !validPassword(message.password)) {
      this.send(ws, { type: "auth-error", message: "ชื่อที่แสดงหรือรหัสผ่านไม่ถูกต้อง" });
      return;
    }
    try {
      const state = await this.store.getShared<AuthState>(AUTH_STATE_KEY, emptyAuthState());
      const account = Object.values(state.accounts).find((entry) => entry.normalizedName === clean.normalizedName);
      const passwordMatches = await verifyPassword(account, message.password);
      if (!account || !passwordMatches) {
        this.send(ws, { type: "auth-error", message: "ชื่อที่แสดงหรือรหัสผ่านไม่ถูกต้อง" });
        return;
      }
      const token = makeAuthToken();
      await this.store.mutateShared<AuthState>(AUTH_STATE_KEY, emptyAuthState(), (current) => {
        addAuthSession(current, account.id, token);
        return current;
      });
      this.setAuthenticatedUser(ws, account, token);
      this.send(ws, { type: "auth-success", token, user: publicAuthUser(account) });
    } catch (error) {
      console.error("[animal-typing] account login failed", error);
      this.send(ws, { type: "auth-error", message: "เข้าสู่ระบบไม่สำเร็จ กรุณาลองอีกครั้ง" });
    }
  }

  private async handleAuthResume(ws: WebSocket, tokenValue: unknown): Promise<void> {
    const token = String(tokenValue ?? "");
    if (token.length < 40 || token.length > 100) {
      this.send(ws, { type: "auth-state", user: null });
      return;
    }
    try {
      const state = await this.store.getShared<AuthState>(AUTH_STATE_KEY, emptyAuthState());
      const account = resolveAuthSession(state, token);
      if (!account) {
        await this.store.mutateShared<AuthState>(AUTH_STATE_KEY, emptyAuthState(), (current) => {
          resolveAuthSession(current, token);
          return current;
        });
        this.send(ws, { type: "auth-state", user: null });
        return;
      }
      this.setAuthenticatedUser(ws, account, token);
      this.send(ws, { type: "auth-state", user: publicAuthUser(account) });
    } catch (error) {
      console.error("[animal-typing] account session resume failed", error);
      this.send(ws, { type: "auth-state", user: null });
    }
  }

  private async handleAuthRename(ws: WebSocket, displayNameValue: unknown): Promise<void> {
    const accountId = this.sockets.get(ws)?.accountId;
    const clean = cleanDisplayName(displayNameValue);
    if (!accountId) {
      this.send(ws, { type: "auth-error", message: "กรุณาเข้าสู่ระบบก่อนเปลี่ยนชื่อ" });
      return;
    }
    if (!clean) {
      this.send(ws, { type: "auth-error", message: "ชื่อที่แสดงต้องมี 2–16 ตัวอักษร" });
      return;
    }

    let renamedAccount: AuthAccount | null = null;
    let nameTaken = false;
    try {
      await this.store.mutateShared<AuthState>(AUTH_STATE_KEY, emptyAuthState(), (state) => {
        renamedAccount = null;
        nameTaken = false;
        const account = state.accounts[accountId];
        if (!account) return state;
        if (account.normalizedName !== clean.normalizedName &&
            Object.values(state.accounts).some((entry) => entry.id !== accountId && entry.normalizedName === clean.normalizedName)) {
          nameTaken = true;
          return state;
        }
        account.displayName = clean.displayName;
        account.normalizedName = clean.normalizedName;
        renamedAccount = account;
        return state;
      });
      const accountAfterRename = renamedAccount as AuthAccount | null;
      if (!accountAfterRename) {
        this.send(ws, {
          type: "auth-error",
          message: nameTaken ? "ชื่อนี้มีคนใช้แล้ว กรุณาเลือกชื่ออื่น" : "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่",
        });
        return;
      }

      const newName = accountAfterRename.displayName;
      await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (state) => {
        const profile = state.profiles[accountId];
        if (profile) profile.name = newName;
        for (const queue of Object.values(state.queues)) {
          for (const entry of queue) if (entry.accountId === accountId) entry.name = newName;
        }
        for (const match of Object.values(state.matches)) {
          for (const player of match.players) if (player.accountId === accountId) player.name = newName;
        }
        return state;
      });

      const roomMeta = this.sockets.get(ws);
      const roomCode = roomMeta?.roomCode;
      if (roomCode) {
        const roomResult = await this.store.mutateRoom(roomCode, (room) => {
          const player = room.players.find((entry) =>
            entry.id === roomMeta?.playerId && entry.connectionId === roomMeta?.connectionId,
          );
          if (!player || player.name === newName) return { value: false, skipSave: true };
          player.name = newName;
          return { value: true };
        });
        if (roomResult.ok && roomResult.room) this.applyRoom(roomResult.room);
      }

      const user = publicAuthUser(accountAfterRename);
      for (const [other, meta] of this.sockets) {
        if (meta.accountId === accountId) this.send(other, { type: "auth-state", user });
      }
    } catch (error) {
      console.error("[animal-typing] account rename failed", error);
      this.send(ws, { type: "auth-error", message: "เปลี่ยนชื่อไม่สำเร็จ กรุณาลองอีกครั้ง" });
    }
  }

  private async handleAuthLogout(ws: WebSocket): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    if (meta.roomCode) {
      const room = await this.store.getRoom(meta.roomCode).catch(() => null);
      if (room?.rankedMatchId && effectivePhase(room, Date.now()) !== "ended") {
        this.send(ws, { type: "auth-error", message: "ออกจากระบบได้หลังจบแมตช์ Ranked" });
        return;
      }
    }
    const token = meta.authToken;
    const accountId = meta.accountId;
    meta.authToken = null;
    meta.accountId = null;
    if (token) {
      if (accountId) {
        await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (state) => {
          cancelRankedSearch(state, accountId);
          return state;
        }).catch((error) => console.error("[animal-typing] ranked logout cleanup failed", error));
      }
      await this.store.mutateShared<AuthState>(AUTH_STATE_KEY, emptyAuthState(), (state) => {
        removeAuthSession(state, token);
        return state;
      }).catch((error) => console.error("[animal-typing] account logout failed", error));
    }
    this.send(ws, { type: "auth-state", user: null });
  }

  private setAuthenticatedUser(ws: WebSocket, account: AuthAccount, token: string): void {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    meta.accountId = account.id;
    meta.authToken = token;
  }

  private allowAuthAttempt(ws: WebSocket): boolean {
    const now = Date.now();
    const attempt = this.authAttempts.get(ws);
    if (!attempt || now - attempt.since >= 60_000) {
      this.authAttempts.set(ws, { since: now, count: 1 });
      return true;
    }
    if (attempt.count >= 8) {
      this.send(ws, { type: "auth-error", message: "ลองเข้าสู่ระบบบ่อยเกินไป รอสักครู่แล้วลองใหม่" });
      return false;
    }
    attempt.count += 1;
    return true;
  }

  private async getAuthenticatedAccount(accountId: string): Promise<AuthAccount | null> {
    const state = await this.store.getShared<AuthState>(AUTH_STATE_KEY, emptyAuthState());
    return Object.values(state.accounts).find((account) => account.id === accountId) ?? null;
  }

  private async handleRankedSearch(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "ranked-search" }>,
  ): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta || meta.roomCode) {
      this.sendError(ws, "ออกจากห้องก่อนเริ่มค้นหา Ranked");
      return;
    }
    const accountId = meta.accountId;
    if (!accountId) {
      this.send(ws, { type: "auth-error", message: "กรุณาเข้าสู่ระบบก่อนเล่น Ranked" });
      return;
    }
    if (!isRankedSize(message.size)) {
      this.sendError(ws, "ข้อมูลค้นหา Ranked ไม่ถูกต้อง");
      return;
    }
    try {
      const account = await this.getAuthenticatedAccount(accountId);
      if (!account) {
        this.send(ws, { type: "auth-error", message: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" });
        return;
      }
      await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (state) => {
        startRankedSearch(state, {
          accountId,
          name: account.displayName,
          avatar: cleanAvatar(message.avatar),
          size: message.size,
          queuedAt: Date.now(),
        });
        return state;
      });
      await this.handleRankedStatus(ws);
    } catch (error) {
      console.error("[animal-typing] ranked search failed", error);
      this.sendError(ws, "เริ่มค้นหา Ranked ไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  private async handleRankedCancel(ws: WebSocket): Promise<void> {
    const accountId = this.sockets.get(ws)?.accountId;
    if (!accountId) {
      this.send(ws, { type: "auth-error", message: "กรุณาเข้าสู่ระบบก่อนยกเลิกคิว" });
      return;
    }
    try {
      await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (state) => {
        cancelRankedSearch(state, accountId);
        return state;
      });
      this.send(ws, { type: "ranked-status", status: { kind: "idle" } });
    } catch (error) {
      console.error("[animal-typing] ranked cancel failed", error);
      this.sendError(ws, "ยกเลิกคิวไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  private async handleRankedStatus(ws: WebSocket): Promise<void> {
    const accountId = this.sockets.get(ws)?.accountId;
    if (!accountId) {
      this.send(ws, { type: "auth-error", message: "กรุณาเข้าสู่ระบบเพื่อใช้ Ranked" });
      return;
    }
    try {
      let state = await this.store.getShared<RankedState>(RANKED_STATE_KEY, emptyRankedState());
      if (rankedNeedsPrune(state, Date.now())) {
        state = await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (current) => {
          pruneRankedState(current);
          return current;
        });
      }
      let status = rankedStatus(state, accountId);
      if (status.kind === "searching" && canCreateRankedMatch(state, status.size)) {
        const queuedSize = status.size;
        state = await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (current) => {
          tryCreateRankedMatch(current, queuedSize);
          return current;
        });
        status = rankedStatus(state, accountId);
      }
      if (status.kind === "matched") {
        await this.attachRankedPlayer(ws, accountId, status.roomCode);
        return;
      }
      this.send(ws, { type: "ranked-status", status });
    } catch (error) {
      console.error("[animal-typing] ranked status failed", error);
      this.sendError(ws, "โหลดสถานะ Ranked ไม่สำเร็จ");
    }
  }

  private async handleRankedConfirm(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "ranked-confirm" }>,
  ): Promise<void> {
    const accountId = this.sockets.get(ws)?.accountId;
    if (!accountId) {
      this.send(ws, { type: "auth-error", message: "กรุณาเข้าสู่ระบบก่อนยืนยันแมตช์" });
      return;
    }
    let matchToCreate: RankedMatch | null = null;
    try {
      const state = await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (current) => {
        matchToCreate = acceptRankedMatch(
          current,
          accountId,
          String(message.matchId),
          Boolean(message.accept),
        );
        return current;
      });
      if (matchToCreate) {
        await this.createRankedRoom(matchToCreate);
      } else {
        const status = rankedStatus(state, accountId);
        this.send(ws, { type: "ranked-status", status });
      }
    } catch (error) {
      console.error("[animal-typing] ranked confirmation failed", error);
      this.sendError(ws, "ยืนยันแมตช์ไม่สำเร็จ ลองอีกครั้ง");
    }
  }

  private async handleRankedLeaderboard(ws: WebSocket, sizeValue: unknown): Promise<void> {
    const accountId = this.sockets.get(ws)?.accountId;
    if (!accountId) {
      this.send(ws, { type: "auth-error", message: "กรุณาเข้าสู่ระบบเพื่อดูอันดับ" });
      return;
    }
    if (!isRankedSize(sizeValue)) return;
    try {
      const state = await this.store.getShared<RankedState>(RANKED_STATE_KEY, emptyRankedState());
      const entries = Object.entries(state.profiles)
        .map(([id, profile]) => ({
          name: profile.name,
          avatar: profile.avatar,
          rating: profile.ratings[String(sizeValue)] ?? 600,
          played: profile.played[String(sizeValue)] ?? 0,
        }))
        .filter((entry) => entry.played > 0)
        .sort((a, b) => b.rating - a.rating || b.played - a.played)
        .slice(0, 50);
      const profile = state.profiles[accountId];
      const rating = profile?.ratings[String(sizeValue)] ?? 600;
      this.send(ws, {
        type: "ranked-leaderboard",
        size: sizeValue,
        entries,
        self: { rating, played: profile?.played[String(sizeValue)] ?? 0, tier: rankedTier(rating) },
      });
    } catch (error) {
      console.error("[animal-typing] ranked leaderboard failed", error);
      this.sendError(ws, "โหลดอันดับไม่สำเร็จ");
    }
  }

  private async createRankedRoom(match: RankedMatch): Promise<void> {
    const first = match.players[0];
    if (!first) return;
    let room: RoomRecord | null = null;
    for (let attempt = 0; attempt < 80; attempt += 1) {
      const candidate = createRoom(generateRoomCode(), createPlayer(first, 1));
      room = candidate;
      candidate.rankedMatchId = match.id;
      candidate.rankedSize = match.size;
      candidate.players[0].rankedAccountId = first.accountId;
      for (const [index, player] of match.players.slice(1).entries()) {
        const record = createPlayer(player, index + 2);
        record.rankedAccountId = player.accountId;
        candidate.players.push(record);
      }
      startRound(candidate, Date.now());
      if (await this.store.createRoom(candidate)) break;
      room = null;
    }
    if (!room) throw new Error("could not allocate ranked room");

    try {
      await Promise.all(room.players.map((player) =>
        this.store.saveSession(player.token, { roomCode: room!.code, playerId: player.id }),
      ));
      await this.store.mutateShared<RankedState>(RANKED_STATE_KEY, emptyRankedState(), (state) => {
        const current = state.matches[match.id];
        if (current?.phase === "creating") {
          current.phase = "matched";
          current.roomCode = room!.code;
          current.players.forEach((entry, index) => {
            entry.playerId = room!.players[index]?.id;
          });
        }
        return state;
      });
    } catch (error) {
      await this.store.deleteRoom(room.code).catch(() => undefined);
      throw error;
    }
  }

  private async attachRankedPlayer(ws: WebSocket, accountId: string, roomCode: string): Promise<void> {
    const result = await this.store.mutateRoom(roomCode, (room) => {
      const player = room.players.find((entry) => entry.rankedAccountId === accountId);
      if (!player) return { value: null, skipSave: true };
      player.connectionId = randomUUID();
      player.connected = true;
      player.disconnectedAt = 0;
      return { value: player };
    });
    if (!result.ok || !result.room || !result.value) {
      this.sendError(ws, "ไม่พบห้อง Ranked ที่จับคู่ไว้");
      return;
    }
    const player = result.value;
    this.setMeta(ws, result.room, player, player.token);
    this.applyRoom(result.room, [], ws);
    this.send(ws, {
      type: "joined",
      selfId: player.id,
      room: publicRoom(result.room, Date.now()),
      token: player.token,
      resumed: true,
    });
  }

  private async settleRankedRoom(room: RoomRecord): Promise<void> {
    if (!room.rankedMatchId || this.rankedSettlements.has(room.rankedMatchId)) return;
    this.rankedSettlements.add(room.rankedMatchId);
    try {
      await this.store.mutateShared<RankedState>(
        RANKED_STATE_KEY,
        emptyRankedState(),
        (state) => {
          finishRankedMatch(
            state,
            room.rankedMatchId!,
            room.players
              .filter((player) => player.rankedAccountId)
              .map((player) => ({ accountId: player.rankedAccountId!, score: player.score })),
          );
          return state;
        },
      );
    } catch (error) {
      this.rankedSettlements.delete(room.rankedMatchId);
      console.error("[animal-typing] ranked settlement failed", error);
      throw error;
    }
  }

  private async handleCreate(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "create" }>,
  ): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    if (meta.roomCode) {
      this.sendError(ws, "คุณอยู่ในห้องแล้ว");
      return;
    }

    const player = createPlayer(message, 1);
    let room: RoomRecord | null = null;

    try {
      for (let attempt = 0; attempt < 80; attempt += 1) {
        const candidate = createRoom(generateRoomCode(), player);
        if (await this.store.createRoom(candidate)) {
          room = candidate;
          break;
        }
      }
    } catch (error) {
      console.error("[animal-typing] create room failed", error);
      this.sendError(ws, "สร้างห้องไม่สำเร็จ กรุณาลองอีกครั้ง");
      return;
    }

    if (!room) {
      this.sendError(ws, "สร้างห้องไม่สำเร็จ กรุณาลองอีกครั้ง");
      return;
    }

    try {
      await this.store.saveSession(player.token, {
        roomCode: room.code,
        playerId: player.id,
      });
    } catch (error) {
      console.error("[animal-typing] save session failed", error);
      await this.store.deleteRoom(room.code).catch(() => undefined);
      this.sendError(ws, "สร้างห้องไม่สำเร็จ กรุณาลองอีกครั้ง");
      return;
    }

    if (!this.sockets.has(ws)) return;
    this.setMeta(ws, room, player, player.token);
    this.applyRoom(room, [], ws);
    this.send(ws, {
      type: "joined",
      selfId: player.id,
      room: publicRoom(room, Date.now()),
      token: player.token,
    });
  }

  private async handleJoin(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "join" }>,
  ): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    if (meta.roomCode) {
      this.sendError(ws, "คุณอยู่ในห้องแล้ว");
      return;
    }

    const code = String(message.code ?? "").replace(/\D/g, "").slice(0, 4);
    if (code.length !== 4) {
      this.sendError(ws, "กรุณากรอกรหัสห้อง 4 หลัก");
      return;
    }

    type JoinValue =
      | { ok: true; player: PlayerRecord; event: GameEvent }
      | { ok: false; error: string };

    let result: MutationResult<JoinValue>;
    try {
      result = await this.store.mutateRoom<JoinValue>(code, async (room) => {
        const now = Date.now();
        if (effectivePhase(room, now) !== "lobby") {
          return {
            value: {
              ok: false,
              error: "ห้องนี้เริ่มเกมแล้ว รอให้ Host เปิดรอบใหม่",
            },
            skipSave: true,
          };
        }
        if (room.players.length >= MAX_PLAYERS) {
          return {
            value: {
              ok: false,
              error: `ห้องเต็มแล้ว (รับสูงสุด ${MAX_PLAYERS} คน)`,
            },
            skipSave: true,
          };
        }

        const usedSlots = new Set(room.players.map((player) => player.slot));
        let slot = 1;
        while (usedSlots.has(slot) && slot <= MAX_PLAYERS) slot += 1;
        if (slot > MAX_PLAYERS) {
          return {
            value: { ok: false, error: "ห้องเต็มแล้ว" },
            skipSave: true,
          };
        }

        const player = createPlayer(message, slot);
        room.players.push(player);
        const event: GameEvent = {
          kind: "player-joined",
          playerId: player.id,
          name: player.name,
        };
        pushEvent(room, event);
        return { value: { ok: true, player, event } };
      });
    } catch (error) {
      console.error("[animal-typing] join failed", error);
      this.sendError(ws, "เข้าห้องไม่สำเร็จ กรุณาลองอีกครั้ง");
      return;
    }

    if (!result.ok) {
      this.sendError(ws, result.error);
      return;
    }
    if (!result.value.ok || !result.room) {
      this.sendError(
        ws,
        result.value.ok ? "ไม่พบห้องนี้" : result.value.error,
      );
      return;
    }

    const room = result.room;
    const { player, event } = result.value;

    try {
      await this.store.saveSession(player.token, {
        roomCode: room.code,
        playerId: player.id,
      });
    } catch (error) {
      console.error("[animal-typing] save session failed", error);
    }

    if (!this.sockets.has(ws)) return;

    this.setMeta(ws, room, player, player.token);
    this.applyRoom(room, [event], ws);
    this.send(ws, {
      type: "joined",
      selfId: player.id,
      room: publicRoom(room, Date.now()),
      token: player.token,
    });
  }

  private async handleResume(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "resume" }>,
  ): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    if (meta.roomCode) return;

    const token = String(message.token ?? "");
    if (!token) {
      this.sendResumeFailed(ws);
      return;
    }

    let session: SessionRecord | null;
    try {
      session = await this.store.getSession(token);
    } catch (error) {
      console.error("[animal-typing] load session failed", error);
      this.sendError(ws, "เชื่อมต่อห้องเดิมไม่สำเร็จ กรุณาลองอีกครั้ง");
      return;
    }
    if (!session) {
      this.sendResumeFailed(ws);
      return;
    }

    type ResumeValue = { ok: true; player: PlayerRecord } | { ok: false };

    let result: MutationResult<ResumeValue>;
    try {
      result = await this.store.mutateRoom<ResumeValue>(
        session.roomCode,
        (room) => {
          const player = room.players.find(
            (entry) => entry.id === session.playerId,
          );
          if (!player) {
            return { value: { ok: false }, skipSave: true };
          }

          player.connectionId = randomUUID();
          player.connected = true;
          player.disconnectedAt = 0;

          if (
            !room.hostId ||
            !room.players.some((entry) => entry.id === room.hostId)
          ) {
            room.hostId = nextHostId(room);
          }

          return { value: { ok: true, player } };
        },
      );
    } catch (error) {
      console.error("[animal-typing] resume failed", error);
      this.sendError(ws, "เชื่อมต่อห้องเดิมไม่สำเร็จ กรุณาลองอีกครั้ง");
      return;
    }

    if (!result.ok || !result.value.ok || !result.room) {
      await this.store.deleteSession(token).catch(() => undefined);
      this.sendResumeFailed(ws);
      return;
    }

    const room = result.room;
    const player = result.value.player;
    if (!this.sockets.has(ws)) return;

    // If this session was duplicated in another tab on this instance, close
    // the older socket. The old socket's close handler will not mark the
    // player offline because the connection id has already changed.
    for (const [other, otherMeta] of this.sockets) {
      if (
        other !== ws &&
        otherMeta.roomCode === room.code &&
        otherMeta.playerId === player.id
      ) {
        this.clearMeta(other);
        this.send(other, { type: "left" });
        try {
          other.close();
        } catch {
          // Ignore close failures.
        }
      }
    }

    this.setMeta(ws, room, player, token);
    this.cacheRoom(room);
    this.send(ws, {
      type: "joined",
      selfId: player.id,
      room: publicRoom(room, Date.now()),
      token,
      resumed: true,
    });
  }

  private async handleLeave(ws: WebSocket): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    if (!meta.roomCode || !meta.playerId || !meta.connectionId) {
      this.clearMeta(ws);
      this.send(ws, { type: "left" });
      return;
    }

    const { roomCode, playerId, connectionId, token } = meta;

    try {
      const room = await this.store.getRoom(roomCode);
      if (room?.rankedMatchId && effectivePhase(room, Date.now()) !== "ended") {
        this.sendError(ws, "ออกจากห้อง Ranked ได้เมื่อแมตช์จบแล้ว");
        return;
      }
      if (room?.rankedMatchId) await this.settleRankedRoom(room);
    } catch (error) {
      console.error("[animal-typing] ranked leave check failed", error);
      this.sendError(ws, "ออกจากห้องไม่ได้ชั่วคราว ลองอีกครั้ง");
      return;
    }

    type LeaveValue =
      | { ok: true; events: GameEvent[]; token: string }
      | { ok: false };

    try {
      const result = await this.store.mutateRoom<LeaveValue>(
        roomCode,
        (room) => {
          const player = room.players.find((entry) => entry.id === playerId);
          if (!player || player.connectionId !== connectionId) {
            return { value: { ok: false }, skipSave: true };
          }

          room.players = room.players.filter(
            (entry) => entry.id !== playerId,
          );
          const wasHost = room.hostId === playerId;
          if (wasHost) room.hostId = nextHostId(room);

          const events: GameEvent[] = [
            { kind: "player-left", playerId, name: player.name },
          ];
          pushEvent(room, events[0]);
          if (wasHost) {
            const hostEvent: GameEvent = {
              kind: "host-changed",
              hostId: room.hostId,
            };
            events.push(hostEvent);
            pushEvent(room, hostEvent);
          }

          return {
            value: { ok: true, events, token: player.token },
            removeRoom: room.players.length === 0,
          };
        },
      );

      if (result.ok && result.value.ok) {
        if (result.room) {
          this.applyRoom(result.room, result.value.events, ws);
        } else {
          this.rooms.delete(roomCode);
        }
      }
    } catch (error) {
      console.error("[animal-typing] leave failed", error);
    } finally {
      if (token) {
        await this.store.deleteSession(token).catch(() => undefined);
      }
      this.clearMeta(ws);
      this.send(ws, { type: "left" });
    }
  }

  private async handleProfile(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "profile" }>,
  ): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta?.roomCode || !meta.playerId || !meta.connectionId) return;

    type Value = { ok: true } | { ok: false; error: string };
    const result = await this.store.mutateRoom<Value>(
      meta.roomCode,
      (room) => {
        if (effectivePhase(room, Date.now()) !== "lobby") {
          return {
            value: {
              ok: false,
              error: "แก้ไขโปรไฟล์ได้เฉพาะในห้องรอเท่านั้น",
            },
            skipSave: true,
          };
        }
        const player = room.players.find(
          (entry) => entry.id === meta.playerId,
        );
        if (!player || player.connectionId !== meta.connectionId) {
          return {
            value: { ok: false, error: "ไม่พบข้อมูลผู้เล่น" },
            skipSave: true,
          };
        }

        if (typeof message.name === "string") {
          player.name = cleanName(message.name, player.slot, player.name);
        }
        if (typeof message.avatar === "string") {
          player.avatar = cleanAvatar(message.avatar);
        }
        return { value: { ok: true } };
      },
    );

    if (!result.ok) {
      this.sendError(ws, result.error);
      return;
    }
    if (!result.value.ok) {
      this.sendError(ws, result.value.error);
      return;
    }
    if (result.room) this.applyRoom(result.room);
  }

  private async handleDuration(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "duration" }>,
  ): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta?.roomCode || !meta.playerId || !meta.connectionId) return;

    type Value =
      | { ok: true; changed: boolean }
      | { ok: false; error: string };
    const result = await this.store.mutateRoom<Value>(
      meta.roomCode,
      (room) => {
        const player = room.players.find(
          (entry) => entry.id === meta.playerId,
        );
        if (!player || player.connectionId !== meta.connectionId) {
          return {
            value: { ok: false, error: "ไม่พบข้อมูลผู้เล่น" },
            skipSave: true,
          };
        }
        if (room.rankedMatchId) {
          return {
            value: { ok: false, error: "แมตช์ Ranked ใช้เวลาและกติกาที่ระบบกำหนด" },
            skipSave: true,
          };
        }
        if (player.id !== room.hostId) {
          return {
            value: {
              ok: false,
              error: "เฉพาะ Host เท่านั้นที่เลือกเวลาเกมได้",
            },
            skipSave: true,
          };
        }
        if (effectivePhase(room, Date.now()) !== "lobby") {
          return { value: { ok: true, changed: false }, skipSave: true };
        }
        if (!DURATIONS.has(message.duration)) {
          return { value: { ok: true, changed: false }, skipSave: true };
        }

        room.duration = message.duration;
        return { value: { ok: true, changed: true } };
      },
    );

    if (!result.ok) {
      this.sendError(ws, result.error);
      return;
    }
    if (!result.value.ok) {
      this.sendError(ws, result.value.error);
      return;
    }
    if (result.value.changed && result.room) this.applyRoom(result.room);
  }

  private async handleStart(ws: WebSocket): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta?.roomCode || !meta.playerId || !meta.connectionId) return;

    type Value =
      | { ok: true; started: boolean; events?: GameEvent[] }
      | { ok: false; error: string };

    const result = await this.store.mutateRoom<Value>(
      meta.roomCode,
      (room) => {
        const player = room.players.find(
          (entry) => entry.id === meta.playerId,
        );
        if (!player || player.connectionId !== meta.connectionId) {
          return {
            value: { ok: false, error: "ไม่พบข้อมูลผู้เล่น" },
            skipSave: true,
          };
        }
        if (player.id !== room.hostId) {
          return {
            value: {
              ok: false,
              error: "เฉพาะ Host เท่านั้นที่เริ่มเกมได้",
            },
            skipSave: true,
          };
        }

        const phase = effectivePhase(room, Date.now());
        if (phase === "starting") {
          return { value: { ok: true, started: false }, skipSave: true };
        }
        if (phase !== "lobby") {
          return {
            value: {
              ok: false,
              error: "เกมกำลังเริ่มหรือเริ่มไปแล้ว",
            },
            skipSave: true,
          };
        }

        startRound(room, Date.now());
        const event: GameEvent = {
          kind: "starting",
          countdown: COUNTDOWN_SECONDS,
          duration: room.duration,
        };
        pushEvent(room, event);
        return { value: { ok: true, started: true, events: [event] } };
      },
    );

    if (!result.ok) {
      this.sendError(ws, result.error);
      return;
    }
    if (!result.value.ok) {
      this.sendError(ws, result.value.error);
      return;
    }
    if (result.value.started && result.room) {
      this.applyRoom(result.room, result.value.events ?? []);
    }
  }

  private async handleType(
    ws: WebSocket,
    message: Extract<ClientMessage, { type: "type" }>,
  ): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta?.roomCode || !meta.playerId || !meta.connectionId) return;
    const receivedAt = Date.now();
    if (receivedAt - meta.lastTypeReceivedAt < 75) return;
    meta.lastTypeReceivedAt = receivedAt;

    type Value =
      | { kind: "ignored" }
      | { kind: "wrong"; word: string }
      | { kind: "correct"; event: GameEvent };

    const result = await this.store.mutateRoom<Value>(
      meta.roomCode,
      (room) => {
        const player = room.players.find(
          (entry) => entry.id === meta.playerId,
        );
        if (!player || player.connectionId !== meta.connectionId) {
          return { value: { kind: "ignored" }, skipSave: true };
        }

        const now = Date.now();
        if (effectivePhase(room, now) !== "playing") {
          return { value: { kind: "ignored" }, skipSave: true };
        }
        const word = cleanWord(message.word);
        if (!word) {
          return { value: { kind: "ignored" }, skipSave: true };
        }

        const animal = findActiveAnimal(room, word, now);
        if (!animal) {
          const shouldSave = player.streak > 0;
          player.streak = 0;
          return { value: { kind: "wrong", word }, skipSave: !shouldSave };
        }

        room.caught.push(animal.id);
        player.streak += 1;
        player.hits += 1;
        player.bestStreak = Math.max(player.bestStreak, player.streak);
        const points = 10 + Math.min(player.streak - 1, 5) * 2;
        player.score += points;

        const event: GameEvent = {
          kind: "correct",
          playerId: player.id,
          playerName: player.name,
          word: animal.word,
          points,
          streak: player.streak,
          score: player.score,
        };
        pushEvent(room, event);
        return { value: { kind: "correct", event } };
      },
    );

    if (!result.ok || !result.room) return;

    if (result.value.kind === "wrong") {
      this.applyRoom(result.room);
      this.sendToPlayer(result.room.code, meta.playerId, {
        type: "feedback",
        ok: false,
        word: result.value.word,
      });
    } else if (result.value.kind === "correct") {
      this.applyRoom(result.room, [result.value.event]);
    }
  }

  private async handleRestart(ws: WebSocket): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta?.roomCode || !meta.playerId || !meta.connectionId) return;

    type Value =
      | { ok: true; event: GameEvent }
      | { ok: false; error: string };

    const result = await this.store.mutateRoom<Value>(
      meta.roomCode,
      (room) => {
        const player = room.players.find(
          (entry) => entry.id === meta.playerId,
        );
        if (!player || player.connectionId !== meta.connectionId) {
          return {
            value: { ok: false, error: "ไม่พบข้อมูลผู้เล่น" },
            skipSave: true,
          };
        }
        if (room.rankedMatchId) {
          return {
            value: { ok: false, error: "แมตช์ Ranked จบรอบเดียว ไม่มีรีแมตช์ในห้องเดิม" },
            skipSave: true,
          };
        }
        if (player.id !== room.hostId) {
          return {
            value: {
              ok: false,
              error: "เฉพาะ Host เท่านั้นที่เริ่มรอบใหม่ได้",
            },
            skipSave: true,
          };
        }
        if (effectivePhase(room, Date.now()) !== "ended") {
          return {
            value: { ok: false, error: "เกมยังไม่จบ" },
            skipSave: true,
          };
        }

        returnToLobby(room);
        const event: GameEvent = { kind: "lobby" };
        pushEvent(room, event);
        return { value: { ok: true, event } };
      },
    );

    if (!result.ok) {
      this.sendError(ws, result.error);
      return;
    }
    if (!result.value.ok) {
      this.sendError(ws, result.value.error);
      return;
    }
    if (result.room) this.applyRoom(result.room, [result.value.event]);
  }

  private async onClose(ws: WebSocket): Promise<void> {
    const meta = this.sockets.get(ws);
    if (!meta) return;

    this.sockets.delete(ws);
    this.alive.delete(ws);
    this.authAttempts.delete(ws);
    this.lastSocketAt = Date.now();

    if (!meta.roomCode || !meta.playerId || !meta.connectionId) return;
    const { roomCode, playerId, connectionId } = meta;

    type Value =
      | { ok: true; disconnectedAt: number }
      | { ok: false };

    try {
      const result = await this.store.mutateRoom<Value>(
        roomCode,
        (room) => {
          const player = room.players.find(
            (entry) => entry.id === playerId,
          );
          if (
            !player ||
            player.connectionId !== connectionId ||
            !player.connected
          ) {
            return { value: { ok: false }, skipSave: true };
          }

          player.connected = false;
          player.disconnectedAt = Date.now();
          return {
            value: { ok: true, disconnectedAt: player.disconnectedAt },
          };
        },
      );

      if (result.ok && result.value.ok) {
        const disconnectedAt = result.value.disconnectedAt;
        const timer = setTimeout(() => {
          void this.removeDisconnected(
            roomCode,
            playerId,
            connectionId,
            disconnectedAt,
          );
        }, DISCONNECT_GRACE_MS);
        timer.unref?.();
      }
    } catch (error) {
      console.error("[animal-typing] disconnect cleanup failed", error);
    }
  }

  private async removeDisconnected(
    roomCode: string,
    playerId: string,
    connectionId: string,
    disconnectedAt: number,
  ): Promise<void> {
    type Value =
      | { ok: true; events: GameEvent[]; token: string }
      | { ok: false };

    try {
      const result = await this.store.mutateRoom<Value>(
        roomCode,
        (room) => {
          const player = room.players.find(
            (entry) => entry.id === playerId,
          );
          if (
            !player ||
            player.connectionId !== connectionId ||
            player.connected ||
            player.disconnectedAt !== disconnectedAt
          ) {
            return { value: { ok: false }, skipSave: true };
          }

          if (room.rankedMatchId && effectivePhase(room, Date.now()) !== "ended") {
            return { value: { ok: false }, skipSave: true };
          }

          room.players = room.players.filter(
            (entry) => entry.id !== playerId,
          );
          const wasHost = room.hostId === playerId;
          if (wasHost) room.hostId = nextHostId(room);

          const events: GameEvent[] = [
            { kind: "player-left", playerId, name: player.name },
          ];
          pushEvent(room, events[0]);
          if (wasHost) {
            const hostEvent: GameEvent = {
              kind: "host-changed",
              hostId: room.hostId,
            };
            events.push(hostEvent);
            pushEvent(room, hostEvent);
          }

          return {
            value: { ok: true, events, token: player.token },
            removeRoom: room.players.length === 0,
          };
        },
      );

      if (!result.ok || !result.value.ok) return;
      await this.store.deleteSession(result.value.token).catch(() => undefined);

      if (result.room) {
        this.applyRoom(result.room, result.value.events);
      } else {
        this.rooms.delete(roomCode);
      }
    } catch (error) {
      console.error("[animal-typing] remove disconnected player failed", error);
    }
  }

  private tick(): void {
    const now = Date.now();
    if (this.sockets.size === 0) {
      if (now - this.lastSocketAt > 30_000) {
        this.stopTimers();
      }
      return;
    }

    const due: RoomCache[] = [];
    for (const cache of this.rooms.values()) {
      this.syncPhase(cache, now);
      const phase = cache.lastPhase;
      if (phase === "starting" || phase === "playing") {
        this.broadcastRoom(cache.room);
      }
      if (now >= cache.nextPollAt) {
        due.push(cache);
      }
    }

    if (!this.polling && due.length > 0) {
      void this.pollRooms(due, now);
    }
  }

  private syncPhase(cache: RoomCache, now: number): void {
    const phase = effectivePhase(cache.room, now);
    const previous = cache.lastPhase;
    if (phase === previous) return;

    if (phase === "playing" && previous === "starting") {
      this.broadcastEvents(cache.room.code, [
        { kind: "playing", duration: cache.room.duration },
      ]);
    } else if (phase === "ended" && previous !== "ended") {
      this.broadcastEvents(cache.room.code, [{ kind: "gameover" }]);
    }

    cache.lastPhase = phase;
    if (phase === "ended") {
      this.broadcastRoom(cache.room);
    }
  }

  private async pollRooms(due: RoomCache[], now: number): Promise<void> {
    this.polling = true;
    try {
      for (const cache of due) {
        const phase = effectivePhase(cache.room, now);
        cache.nextPollAt =
          now + (phase === "starting" || phase === "playing" ? POLL_ACTIVE_MS : POLL_IDLE_MS);
      }

      const results = await Promise.all(
        due.map(async (cache) => {
          try {
            return {
              cache,
              room: await this.store.getRoom(cache.room.code),
            };
          } catch (error) {
            console.error("[animal-typing] room poll failed", error);
            return { cache, room: null };
          }
        }),
      );

      for (const { cache, room } of results) {
        if (!room) continue;
        if (
          room.rankedMatchId &&
          effectivePhase(room, Date.now()) === "ended" &&
          !this.rankedSettlements.has(room.rankedMatchId)
        ) {
          void this.settleRankedRoom(room).catch(() => undefined);
        }
        if (
          room.updatedAt === cache.room.updatedAt &&
          room.eventSeq === cache.room.eventSeq
        ) {
          continue;
        }
        this.applyRemoteRoom(cache, room);
      }
    } finally {
      this.polling = false;
    }
  }

  private applyRemoteRoom(cache: RoomCache, room: RoomRecord): void {
    const events =
      room.eventSeq >= cache.lastEventSeq
        ? room.events
            .filter((entry) => entry.seq > cache.lastEventSeq)
            .map((entry) => entry.event)
        : [];

    cache.room = room;
    cache.lastEventSeq = room.eventSeq;

    this.broadcastRoom(room);
    if (events.length > 0) {
      this.broadcastEvents(room.code, events);
    }
    this.syncPhase(cache, Date.now());
  }

  private applyRoom(
    room: RoomRecord,
    events: GameEvent[] = [],
    except?: WebSocket,
  ): void {
    const now = Date.now();
    let cache = this.rooms.get(room.code);
    if (!cache) {
      cache = {
        room,
        lastEventSeq: room.eventSeq,
        lastPhase: effectivePhase(room, now),
        nextPollAt: now + POLL_IDLE_MS,
      };
      this.rooms.set(room.code, cache);
    } else {
      cache.room = room;
      cache.lastEventSeq = room.eventSeq;
      cache.nextPollAt =
        now +
        (effectivePhase(room, now) === "starting" ||
        effectivePhase(room, now) === "playing"
          ? POLL_ACTIVE_MS
          : POLL_IDLE_MS);
    }

    this.broadcastRoom(room, except);
    if (events.length > 0) {
      this.broadcastEvents(room.code, events, except);
    }
    this.syncPhase(cache, now);
  }

  private cacheRoom(room: RoomRecord): void {
    const now = Date.now();
    const existing = this.rooms.get(room.code);
    if (existing) {
      existing.room = room;
      existing.lastEventSeq = room.eventSeq;
      existing.lastPhase = effectivePhase(room, now);
      existing.nextPollAt = now + POLL_IDLE_MS;
      return;
    }
    this.rooms.set(room.code, {
      room,
      lastEventSeq: room.eventSeq,
      lastPhase: effectivePhase(room, now),
      nextPollAt: now + POLL_IDLE_MS,
    });
  }

  private broadcastRoom(room: RoomRecord, except?: WebSocket): void {
    const message: ServerMessage = {
      type: "room",
      room: publicRoom(room, Date.now()),
    };
    for (const [ws, meta] of this.sockets) {
      if (ws !== except && meta.roomCode === room.code) {
        this.send(ws, message);
      }
    }
  }

  private broadcastEvents(
    roomCode: string,
    events: GameEvent[],
    except?: WebSocket,
  ): void {
    for (const [ws, meta] of this.sockets) {
      if (ws === except || meta.roomCode !== roomCode) continue;
      for (const event of events) {
        this.send(ws, { type: "event", ...event });
      }
    }
  }

  private sendToPlayer(
    roomCode: string,
    playerId: string,
    payload: ServerMessage,
  ): void {
    for (const [ws, meta] of this.sockets) {
      if (meta.roomCode === roomCode && meta.playerId === playerId) {
        this.send(ws, payload);
      }
    }
  }

  private send(ws: WebSocket, payload: ServerMessage): void {
    if (ws.readyState !== WebSocket.OPEN) return;
    try {
      ws.send(JSON.stringify(payload));
    } catch (error) {
      console.error("[animal-typing] websocket send failed", error);
    }
  }

  private sendError(ws: WebSocket, message: string): void {
    this.send(ws, { type: "error", message });
  }

  private sendResumeFailed(ws: WebSocket): void {
    this.send(ws, {
      type: "resume-failed",
      message: "ห้องเดิมปิดแล้ว กรุณาสร้างห้องใหม่",
    });
  }

  private setMeta(
    ws: WebSocket,
    room: RoomRecord,
    player: PlayerRecord,
    token: string,
  ): void {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    meta.roomCode = room.code;
    meta.playerId = player.id;
    meta.connectionId = player.connectionId;
    meta.token = token;
  }

  private clearMeta(ws: WebSocket): void {
    const meta = this.sockets.get(ws);
    if (!meta) return;
    meta.roomCode = null;
    meta.playerId = null;
    meta.connectionId = null;
    meta.token = null;
  }

  private ensureTimers(): void {
    if (!this.timer) {
      this.timer = setInterval(() => this.tick(), 100);
      this.timer.unref?.();
    }
    if (!this.heartbeat) {
      this.heartbeat = setInterval(() => this.pingSockets(), 30_000);
      this.heartbeat.unref?.();
    }
  }

  private stopTimers(): void {
    if (this.timer) clearInterval(this.timer);
    if (this.heartbeat) clearInterval(this.heartbeat);
    this.timer = null;
    this.heartbeat = null;
    this.rooms.clear();
  }

  private pingSockets(): void {
    for (const ws of this.sockets.keys()) {
      if (this.alive.get(ws) === false) {
        try {
          ws.terminate();
        } catch {
          // Ignore termination failures.
        }
        continue;
      }
      this.alive.set(ws, false);
      try {
        ws.ping();
      } catch {
        // Ignore ping failures; the close handler cleans up.
      }
    }
  }
}

const globalForHub = globalThis as typeof globalThis & {
  __animalTypingHub?: GameHub;
};

export function getGameHub(): GameHub {
  globalForHub.__animalTypingHub ??= new GameHub();
  return globalForHub.__animalTypingHub;
}

function rawToString(raw: RawData): string {
  if (Array.isArray(raw)) return Buffer.concat(raw).toString();
  if (raw instanceof ArrayBuffer) return Buffer.from(raw).toString();
  return raw.toString();
}

function isRankedSize(value: unknown): value is RankedSize {
  return value === 2 || value === 3 || value === 4;
}

function publicAuthUser(account: AuthAccount): AuthUser {
  return { id: account.id, displayName: account.displayName };
}

function rankedNeedsPrune(state: RankedState, now: number): boolean {
  return (
    Object.values(state.queues).some((queue) => queue.some((entry) => now - entry.queuedAt >= 10 * 60_000)) ||
    Object.values(state.matches).some((match) => match.phase === "confirm" && now >= match.deadlineAt)
  );
}
