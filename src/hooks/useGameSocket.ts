"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { sound } from "@/lib/sound";
import type {
  AuthUser,
  ClientMessage,
  EventEnvelope,
  GameEvent,
  Profile,
  RankedLeaderboardEntry,
  RankedSize,
  RankedStatus,
  RoomState,
  ServerMessage,
} from "@/lib/protocol";

export type ConnectionState = "connecting" | "open" | "closed";

export interface ToastState {
  id: number;
  message: string;
  tone: "error" | "info";
}

export interface FeedbackState {
  id: number;
  ok: boolean;
  word?: string;
}

export function useGameSocket() {
  const [connection, setConnection] = useState<ConnectionState>("connecting");
  const [room, setRoom] = useState<RoomState | null>(null);
  const [selfId, setSelfId] = useState<string | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [feedback, setFeedback] = useState<FeedbackState | null>(null);
  const [event, setEvent] = useState<EventEnvelope | null>(null);
  const [rankedStatus, setRankedStatus] = useState<RankedStatus>({ kind: "idle" });
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authError, setAuthError] = useState<string | null>(null);
  const [rankedLeaderboard, setRankedLeaderboard] = useState<{
    size: RankedSize;
    entries: RankedLeaderboardEntry[];
    self: { rating: number; played: number; tier: string };
  } | null>(null);

  const latestRoomRef = useRef<RoomState | null>(null);
  const renderedRoomRef = useRef<RoomState | null>(null);
  const lastRoomRenderAtRef = useRef(0);
  const roomRenderTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const socketRef = useRef<WebSocket | null>(null);
  const reconnectRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const feedbackTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const unmountedRef = useRef(false);
  const selfIdRef = useRef<string | null>(null);
  const lastCountdownRef = useRef(0);
  const nonceRef = useRef(0);
  const feedbackSeqRef = useRef(0);
  const toastSeqRef = useRef(0);
  const connectedOnceRef = useRef(false);
  const reconnectAttemptRef = useRef(0);
  const resumeTokenRef = useRef<string | null>(null);
  const sharedWarningShownRef = useRef(false);

  const clearRenderedRoom = useCallback(() => {
    if (roomRenderTimerRef.current) clearTimeout(roomRenderTimerRef.current);
    roomRenderTimerRef.current = null;
    latestRoomRef.current = null;
    renderedRoomRef.current = null;
    lastRoomRenderAtRef.current = 0;
    setRoom(null);
  }, []);

  const showToast = useCallback(
    (message: string, tone: "error" | "info" = "error") => {
      toastSeqRef.current += 1;
      setToast({ id: toastSeqRef.current, message, tone });
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      toastTimerRef.current = setTimeout(() => setToast(null), 3800);
    },
    [],
  );

  const applyRoom = useCallback((next: RoomState, immediate = false) => {
    latestRoomRef.current = next;
    const previous = renderedRoomRef.current;
    const renderLatestRoom = () => {
      const latest = latestRoomRef.current;
      if (!latest) return;
      setRoom(latest);
      renderedRoomRef.current = latest;
      lastRoomRenderAtRef.current = performance.now();
      roomRenderTimerRef.current = null;
    };
    const now = performance.now();
    const phaseChanged = previous?.phase !== next.phase;
    const elapsed = now - lastRoomRenderAtRef.current;
    if (immediate || !previous || phaseChanged || elapsed >= 80) {
      if (roomRenderTimerRef.current) clearTimeout(roomRenderTimerRef.current);
      renderLatestRoom();
    } else if (!roomRenderTimerRef.current) {
      roomRenderTimerRef.current = setTimeout(renderLatestRoom, 80 - elapsed);
    }

    if (next.phase === "starting") {
      if (
        next.countdown >= 1 &&
        next.countdown <= 5 &&
        next.countdown !== lastCountdownRef.current
      ) {
        sound.countdown(next.countdown);
      }
      lastCountdownRef.current = next.countdown;
    } else {
      lastCountdownRef.current = 0;
    }
  }, []);

  const handleMessage = useCallback(
    (message: ServerMessage) => {
      switch (message.type) {
        case "hello":
          if (message.shared === false && !sharedWarningShownRef.current) {
            sharedWarningShownRef.current = true;
            showToast(
              "โหมดทดลอง: ยังไม่มี storage กลาง บัญชีและห้องอาจไม่ซิงก์ข้ามเซิร์ฟเวอร์",
              "info",
            );
          }
          break;

        case "joined":
          setRankedStatus({ kind: "idle" });
          selfIdRef.current = message.selfId;
          setSelfId(message.selfId);
          if (message.token) {
            resumeTokenRef.current = message.token;
            storeResumeToken(message.token);
          }
          applyRoom(message.room, true);
          sound.join();
          if (message.resumed) {
            showToast("กลับเข้าห้องเดิมแล้ว", "info");
          }
          break;

        case "room":
          applyRoom(message.room);
          break;

        case "ranked-status":
          setRankedStatus(message.status);
          break;

        case "ranked-leaderboard":
          setRankedLeaderboard({
            size: message.size,
            entries: message.entries,
            self: message.self,
          });
          break;

        case "auth-success":
          storeAuthToken(message.token);
          setAuthUser(message.user);
          setAuthError(null);
          break;

        case "auth-state":
          setAuthUser(message.user);
          if (!message.user) clearAuthToken();
          setAuthError(null);
          break;

        case "auth-error":
          setAuthError(message.message);
          if (message.message.includes("เซสชันหมดอายุ")) {
            clearAuthToken();
            setAuthUser(null);
          }
          break;

        case "error":
          showToast(message.message, "error");
          sound.error();
          break;

        case "feedback":
          feedbackSeqRef.current += 1;
          setFeedback({
            id: feedbackSeqRef.current,
            ok: message.ok,
            word: message.word,
          });
          if (!message.ok) sound.wrong();
          if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
          feedbackTimerRef.current = setTimeout(() => setFeedback(null), 1700);
          break;

        case "event": {
          const { type: _type, ...payload } = message;
          const envelope: EventEnvelope = {
            ...(payload as GameEvent),
            nonce: ++nonceRef.current,
          };
          setEvent(envelope);

          switch (payload.kind) {
            case "starting":
              sound.starting();
              setFeedback(null);
              break;
            case "playing":
              sound.playing();
              setFeedback(null);
              break;
            case "correct":
              if (payload.playerId === selfIdRef.current) {
                sound.correct();
                setFeedback(null);
                if (feedbackTimerRef.current) {
                  clearTimeout(feedbackTimerRef.current);
                  feedbackTimerRef.current = null;
                }
              } else {
                sound.spawn();
              }
              break;
            case "gameover":
              sound.gameover();
              break;
            case "player-joined":
              if (payload.playerId !== selfIdRef.current) sound.join();
              break;
            case "player-left":
              sound.leave();
              break;
            case "host-changed":
            case "lobby":
              sound.notify();
              break;
          }
          break;
        }

        case "resume-failed":
          resumeTokenRef.current = null;
          clearResumeToken();
          selfIdRef.current = null;
          setSelfId(null);
          clearRenderedRoom();
          showToast(message.message, "error");
          break;

        case "left":
          resumeTokenRef.current = null;
          clearResumeToken();
          selfIdRef.current = null;
          setSelfId(null);
          clearRenderedRoom();
          break;
      }
    },
    [applyRoom, clearRenderedRoom, showToast],
  );

  const connect = useCallback(() => {
    if (unmountedRef.current) return;
    if (typeof window === "undefined") return;

    const existing = socketRef.current;
    if (
      existing &&
      (existing.readyState === WebSocket.OPEN ||
        existing.readyState === WebSocket.CONNECTING)
    ) {
      return;
    }

    setConnection("connecting");
    const ws = new WebSocket(buildSocketUrl());
    socketRef.current = ws;

    ws.onopen = () => {
      if (unmountedRef.current) {
        ws.close();
        return;
      }
      setConnection("open");
      reconnectAttemptRef.current = 0;

      const token = resumeTokenRef.current ?? readResumeToken();
      const authToken = readAuthToken();
      if (authToken) {
        try {
          ws.send(JSON.stringify({ type: "auth-resume", token: authToken } satisfies ClientMessage));
        } catch {
          // The close handler will reconnect.
        }
      }
      if (connectedOnceRef.current && !token) {
        showToast("เชื่อมต่อเซิร์ฟเวอร์ใหม่แล้ว", "info");
      }
      connectedOnceRef.current = true;

      if (token) {
        resumeTokenRef.current = token;
        try {
          ws.send(JSON.stringify({ type: "resume", token } satisfies ClientMessage));
        } catch {
          // The close handler will reconnect.
        }
      }
    };

    ws.onmessage = (messageEvent) => {
      try {
        const parsed = JSON.parse(messageEvent.data as string) as ServerMessage;
        if (parsed && typeof parsed.type === "string") {
          handleMessage(parsed);
        }
      } catch {
        // Ignore malformed frames.
      }
    };

    ws.onclose = () => {
      const isCurrent = socketRef.current === ws;
      if (isCurrent) socketRef.current = null;
      if (!isCurrent || unmountedRef.current) return;

      setConnection("closed");
      selfIdRef.current = null;
      setSelfId(null);
      clearRenderedRoom();

      if (connectedOnceRef.current) {
        showToast("การเชื่อมต่อขาดหาย กำลังเชื่อมต่อใหม่...", "error");
      }

      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      const attempt = reconnectAttemptRef.current;
      reconnectAttemptRef.current = attempt + 1;
      const delay = Math.min(1000 * 2 ** Math.min(attempt, 4), 15_000);
      reconnectRef.current = setTimeout(() => connect(), delay);
    };

    ws.onerror = () => {
      // The close handler drives the reconnect flow.
    };
  }, [clearRenderedRoom, handleMessage, showToast]);

  useEffect(() => {
    unmountedRef.current = false;
    connect();

    return () => {
      unmountedRef.current = true;
      if (reconnectRef.current) clearTimeout(reconnectRef.current);
      if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
      if (feedbackTimerRef.current) clearTimeout(feedbackTimerRef.current);
      if (roomRenderTimerRef.current) clearTimeout(roomRenderTimerRef.current);
      const ws = socketRef.current;
      socketRef.current = null;
      ws?.close();
    };
  }, [connect]);

  const send = useCallback(
    (message: ClientMessage) => {
      const ws = socketRef.current;
      if (ws?.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify(message));
      } else {
        showToast("ยังไม่เชื่อมต่อเซิร์ฟเวอร์ กรุณารอสักครู่", "error");
      }
    },
    [showToast],
  );

  const createRoom = useCallback(
    (profile: Profile) =>
      send({ type: "create", name: profile.name, avatar: profile.avatar }),
    [send],
  );

  const joinRoom = useCallback(
    (code: string, profile: Profile) =>
      send({ type: "join", code, name: profile.name, avatar: profile.avatar }),
    [send],
  );

  const updateProfile = useCallback(
    (profile: Profile) =>
      send({ type: "profile", name: profile.name, avatar: profile.avatar }),
    [send],
  );

  const setDuration = useCallback(
    (duration: number) => send({ type: "duration", duration }),
    [send],
  );

  const startGame = useCallback(() => send({ type: "start" }), [send]);
  const submitWord = useCallback(
    (word: string) => send({ type: "type", word }),
    [send],
  );
  const restartGame = useCallback(() => send({ type: "restart" }), [send]);

  const register = useCallback(
    (displayName: string, password: string) => {
      setAuthError(null);
      send({ type: "auth-register", displayName, password });
    },
    [send],
  );

  const login = useCallback(
    (displayName: string, password: string) => {
      setAuthError(null);
      send({ type: "auth-login", displayName, password });
    },
    [send],
  );

  const logout = useCallback(() => {
    clearAuthToken();
    setAuthUser(null);
    setAuthError(null);
    send({ type: "auth-logout" });
  }, [send]);

  const renameAccount = useCallback(
    (displayName: string) => {
      setAuthError(null);
      send({ type: "auth-rename", displayName });
    },
    [send],
  );

  const startRankedSearch = useCallback(
    (size: RankedSize, profile: Profile) =>
      send({
        type: "ranked-search",
        size,
        avatar: profile.avatar,
      }),
    [send],
  );

  const cancelRankedSearch = useCallback(
    () => send({ type: "ranked-cancel" }),
    [send],
  );

  const requestRankedStatus = useCallback(
    () => send({ type: "ranked-status" }),
    [send],
  );

  const confirmRankedMatch = useCallback(
    (matchId: string, accept: boolean) =>
      send({ type: "ranked-confirm", matchId, accept }),
    [send],
  );

  const requestRankedLeaderboard = useCallback(
    (size: RankedSize) =>
      send({ type: "ranked-leaderboard", size }),
    [send],
  );

  const leaveRoom = useCallback(() => {
    send({ type: "leave" });
    resumeTokenRef.current = null;
    clearResumeToken();
    selfIdRef.current = null;
    setSelfId(null);
    clearRenderedRoom();
  }, [clearRenderedRoom, send]);

  const isHost = Boolean(room && selfId && room.hostId === selfId);

  return {
    connection,
    room,
    selfId,
    isHost,
    toast,
    feedback,
    event,
    authUser,
    authError,
    createRoom,
    joinRoom,
    updateProfile,
    setDuration,
    startGame,
    submitWord,
    restartGame,
    register,
    login,
    logout,
    renameAccount,
    rankedStatus,
    rankedLeaderboard,
    startRankedSearch,
    cancelRankedSearch,
    requestRankedStatus,
    confirmRankedMatch,
    requestRankedLeaderboard,
    leaveRoom,
    clearToast: () => setToast(null),
    retryConnection: connect,
  };
}

const RESUME_TOKEN_KEY = "animal-typing-resume-token";
const AUTH_TOKEN_KEY = "animal-typing-auth-token";

function readAuthToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.localStorage.getItem(AUTH_TOKEN_KEY);
  } catch {
    return null;
  }
}

function storeAuthToken(token: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(AUTH_TOKEN_KEY, token);
  } catch {
    // Authentication still works until this tab is closed if storage is unavailable.
  }
}

function clearAuthToken(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(AUTH_TOKEN_KEY);
  } catch {
    // Ignore storage failures.
  }
}

function readResumeToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(RESUME_TOKEN_KEY);
  } catch {
    return null;
  }
}

function storeResumeToken(token: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(RESUME_TOKEN_KEY, token);
  } catch {
    // Storage can be unavailable in private modes; in-memory resume still works.
  }
}

function clearResumeToken(): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.removeItem(RESUME_TOKEN_KEY);
  } catch {
    // Ignore storage failures.
  }
}

function buildSocketUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_WS_URL?.trim();
  if (explicit) {
    if (explicit.startsWith("https://")) {
      return `wss://${explicit.slice("https://".length)}`;
    }
    if (explicit.startsWith("http://")) {
      return `ws://${explicit.slice("http://".length)}`;
    }
    return explicit;
  }

  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}/api/ws`;
}

export type GameSocket = ReturnType<typeof useGameSocket>;
