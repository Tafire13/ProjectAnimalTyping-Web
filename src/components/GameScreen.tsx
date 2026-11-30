"use client";

import { type FormEvent, useEffect, useRef, useState } from "react";
import type { FeedbackState } from "@/hooks/useGameSocket";
import {
  formatTime,
  type EventEnvelope,
  type PlayerState,
  type RoomState,
} from "@/lib/protocol";
import { sound } from "@/lib/sound";
import { AnimalSprite } from "./AnimalSprite";
import { SfxButton } from "./SfxButton";
import { SoundToggle } from "./SoundToggle";

type FeedItem = {
  id: number;
  playerId: string;
  playerName: string;
  word: string;
  points: number;
};

const CONFETTI_COLORS = [
  "#ffc94d",
  "#ff7a59",
  "#3f9b62",
  "#4aa8ff",
  "#ff9ecd",
  "#f4e7c3",
];

export function GameScreen({
  room,
  selfId,
  isHost,
  event,
  feedback,
  onType,
  onLeave,
  onRestart,
}: {
  room: RoomState;
  selfId: string | null;
  isHost: boolean;
  event: EventEnvelope | null;
  feedback: FeedbackState | null;
  onType: (word: string) => void;
  onLeave: () => void;
  onRestart: () => void;
}) {
  const [typed, setTyped] = useState("");
  const [feed, setFeed] = useState<FeedItem[]>([]);
  const [hit, setHit] = useState<{
    nonce: number;
    points: number;
    streak: number;
  } | null>(null);
  const [restartRequested, setRestartRequested] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const seenAnimalsRef = useRef<Set<number>>(new Set());
  const feedTimersRef = useRef<Map<number, number>>(new Map());

  const self = room.players.find((player) => player.id === selfId);
  const isPlaying = room.phase === "playing";
  const progress = Math.max(
    0,
    Math.min(100, (room.timeLeft / Math.max(1, room.duration)) * 100),
  );
  const ranking = [...room.players].sort(
    (a, b) => b.score - a.score || b.hits - a.hits || a.slot - b.slot,
  );
  const topScore = ranking[0]?.score ?? 0;
  const winners = ranking.filter((player) => player.score === topScore);
  const winnerNames = winners.map((player) => player.name).join(" & ");
  const wrongFeedback = feedback && !feedback.ok ? feedback : null;

  useEffect(() => {
    if (!isPlaying) return;
    const timer = window.setTimeout(() => inputRef.current?.focus(), 120);
    return () => window.clearTimeout(timer);
  }, [isPlaying]);

  useEffect(() => {
    const current = new Set(room.animals.map((animal) => animal.id));
    let added = 0;
    for (const id of current) {
      if (!seenAnimalsRef.current.has(id)) added += 1;
    }
    seenAnimalsRef.current = current;
    if (added > 0 && room.phase === "playing") {
      sound.spawn();
    }
  }, [room.animals, room.phase]);

  useEffect(() => {
    if (!event || event.kind !== "correct") return;
    if (event.playerId === selfId) return;

    const item: FeedItem = {
      id: event.nonce,
      playerId: event.playerId,
      playerName: event.playerName,
      word: event.word,
      points: event.points,
    };
    setFeed((previous) => [...previous.slice(-2), item]);

    const timer = window.setTimeout(() => {
      setFeed((previous) => previous.filter((entry) => entry.id !== item.id));
      feedTimersRef.current.delete(item.id);
    }, 2600);
    feedTimersRef.current.set(item.id, timer);
  }, [event, selfId]);

  useEffect(() => {
    const timers = feedTimersRef.current;
    return () => {
      for (const timer of timers.values()) window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (!event || event.kind !== "correct" || event.playerId !== selfId) {
      return;
    }
    setHit({
      nonce: event.nonce,
      points: event.points,
      streak: event.streak,
    });
    const timer = window.setTimeout(() => setHit(null), 1300);
    return () => window.clearTimeout(timer);
  }, [event, selfId]);

  useEffect(() => {
    if (!restartRequested) return;
    const timer = window.setTimeout(() => setRestartRequested(false), 6000);
    return () => window.clearTimeout(timer);
  }, [restartRequested]);

  const handleSubmit = (submitEvent: FormEvent<HTMLFormElement>) => {
    submitEvent.preventDefault();
    const word = typed.trim();
    if (!word || !isPlaying) return;
    onType(word);
    setTyped("");
    inputRef.current?.focus();
  };

  return (
    <main className="screen game-screen">
      <header className="game-topbar">
        <div className="brand">
          <span className="brand-badge" aria-hidden="true">
            🐣
          </span>
          <span className="brand-text">
            Animal <em>Typing</em>
          </span>
        </div>

        <div
          className={`timer-card ${room.timeLeft <= 10 ? "is-urgent" : ""}`.trim()}
          aria-label={`เหลือเวลา ${formatTime(room.timeLeft)}`}
        >
          <div className="timer-topline">
            <span>เวลา</span>
            <strong>{formatTime(room.timeLeft)}</strong>
          </div>
          <div className="timer-track" aria-hidden="true">
            <div className="timer-fill" style={{ width: `${progress}%` }} />
          </div>
        </div>

        <div className="game-topbar-actions">
          <span className="round-pill">
            ห้อง {room.code} • รอบ {room.round}
          </span>
          <SoundToggle />
          <SfxButton className="btn btn-small btn-ghost" onClick={onLeave}>
            ออกจากเกม
          </SfxButton>
        </div>
      </header>

      <div className="score-strip" aria-label="คะแนนผู้เล่น">
        {room.players.map((player) => (
          <ScoreChip
            key={player.id}
            player={player}
            isSelf={player.id === selfId}
          />
        ))}
      </div>

      <div className="game-stage">
        <div
          className="game-field"
          onClick={() => inputRef.current?.focus()}
          role="presentation"
        >
          <div className="field-vignette" aria-hidden="true" />
          <div className="field-badge" aria-hidden="true">
            🐾 พิมพ์คำบนป้าย
          </div>

          {room.animals.map((animal) => (
            <AnimalSprite key={animal.id} animal={animal} typed={typed} />
          ))}

          {room.animals.length === 0 && isPlaying && (
            <div className="field-empty" aria-hidden="true">
              <span>🌿</span>
              รอสัตว์ตัวต่อไป...
            </div>
          )}

          {feed.length > 0 && (
            <div className="hit-feed" aria-live="polite">
              {feed.map((item) => (
                <div key={item.id} className="hit-feed-item">
                  <span>⚡</span>
                  <strong>{item.playerName}</strong>
                  <span>เก็บ “{item.word}”</span>
                  <em>+{item.points}</em>
                </div>
              ))}
            </div>
          )}
        </div>

        <form
          className={`typing-bar ${isPlaying ? "" : "is-disabled"}`.trim()}
          onSubmit={handleSubmit}
        >
          <div className="typing-copy">
            <label htmlFor="word-input">
              {isPlaying ? "พิมพ์คำที่เห็นบนสัตว์" : "รอเกมเริ่ม..."}
            </label>
            <span>กด Enter เพื่อส่ง • ตัวแรกที่ถูกได้คะแนน</span>
          </div>
          <div className="typing-row">
            <input
              ref={inputRef}
              id="word-input"
              className="typing-input"
              value={typed}
              onChange={(changeEvent) =>
                setTyped(
                  changeEvent.target.value
                    .replace(/[^a-zA-Z]/g, "")
                    .toLowerCase()
                    .slice(0, 24),
                )
              }
              onKeyDown={(keyEvent) => {
                if (keyEvent.key === " ") keyEvent.preventDefault();
                if (/^[a-zA-Z]$/.test(keyEvent.key)) sound.key();
              }}
              placeholder={isPlaying ? "พิมพ์คำตรงนี้..." : "เกมยังไม่เริ่ม"}
              disabled={!isPlaying}
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              aria-invalid={Boolean(wrongFeedback)}
            />
            <SfxButton
              type="submit"
              className="btn btn-send"
              disabled={!isPlaying || typed.trim().length === 0}
            >
              ส่ง
            </SfxButton>
          </div>

          <div className="typing-feedback-slot" aria-live="polite">
            {hit && (
              <span key={hit.nonce} className="hit-pop">
                +{hit.points} คะแนน
                {hit.streak > 1 && (
                  <em>🔥 คอมโบ x{hit.streak}</em>
                )}
              </span>
            )}
            {!hit && wrongFeedback && (
              <span key={wrongFeedback.id} className="wrong-pop">
                ยังไม่มีคำนี้บนจอ — ลองใหม่!
              </span>
            )}
            {!hit && !wrongFeedback && isPlaying && self && self.streak > 1 && (
              <span className="combo-hint">
                🔥 คอมโบต่อเนื่อง x{self.streak}
              </span>
            )}
          </div>
        </form>
      </div>

      {room.phase === "ended" && (
        <div className="results-overlay" role="dialog" aria-modal="true">
          <div className="confetti" aria-hidden="true">
            {Array.from({ length: 42 }, (_, index) => (
              <span
                key={index}
                style={{
                  left: `${(index * 37) % 100}%`,
                  animationDelay: `${(index % 9) * 0.12}s`,
                  animationDuration: `${2.2 + (index % 5) * 0.35}s`,
                  background: CONFETTI_COLORS[index % CONFETTI_COLORS.length],
                }}
              />
            ))}
          </div>

          <div className="results-card glass-card">
            <span className="card-kicker">จบเกม</span>
            <h2>
              {topScore > 0
                ? `🏆 ${winnerNames} ชนะ!`
                : "🏁 จบเกมแล้ว!"}
            </h2>
            <p className="results-subtitle">
              {topScore > 0
                ? "เก็บคะแนนได้สูงสุดในรอบนี้"
                : "ยังไม่มีใครเก็บคะแนนได้ ลองอีกครั้งนะ"}
            </p>

            <div className="results-list">
              {ranking.map((player, index) => (
                <div
                  key={player.id}
                  className={`result-row ${
                    player.id === selfId ? "is-self" : ""
                  }`.trim()}
                >
                  <span className="result-rank">
                    {index === 0
                      ? "🥇"
                      : index === 1
                        ? "🥈"
                        : index === 2
                          ? "🥉"
                          : index + 1}
                  </span>
                  <span className="result-avatar" aria-hidden="true">
                    {player.avatar}
                  </span>
                  <div className="result-player">
                    <strong>
                      {player.name}
                      {player.isHost && " 👑"}
                    </strong>
                    <span>
                      ถูก {player.hits} คำ • คอมโบสูงสุด x
                      {Math.max(1, player.bestStreak)}
                    </span>
                  </div>
                  <strong className="result-score">{player.score}</strong>
                </div>
              ))}
            </div>

            <div className="results-actions">
              {isHost ? (
                <SfxButton
                  className="btn btn-primary"
                  disabled={restartRequested}
                  onClick={() => {
                    if (restartRequested) return;
                    setRestartRequested(true);
                    onRestart();
                  }}
                >
                  {restartRequested ? (
                    <>
                      <span className="spinner" aria-hidden="true" />
                      กำลังเปิดรอบใหม่...
                    </>
                  ) : (
                    <>
                      <span aria-hidden="true">🔁</span>
                      เล่นอีกครั้ง
                    </>
                  )}
                </SfxButton>
              ) : (
                <span className="waiting-host-note">
                  🐥 รอ Host เปิดรอบใหม่...
                </span>
              )}
              <SfxButton className="btn btn-ghost" onClick={onLeave}>
                ออกจากห้อง
              </SfxButton>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}

function ScoreChip({
  player,
  isSelf,
}: {
  player: PlayerState;
  isSelf: boolean;
}) {
  return (
    <div className={`score-chip ${isSelf ? "is-self" : ""}`.trim()}>
      <span className="score-avatar" aria-hidden="true">
        {player.avatar}
      </span>
      <div className="score-meta">
        <span className="score-name">
          {player.name}
          {player.isHost && <span className="score-crown"> 👑</span>}
        </span>
        {player.streak > 1 && (
          <span className="score-streak">🔥 x{player.streak}</span>
        )}
      </div>
      <strong className="score-value">{player.score}</strong>
    </div>
  );
}
