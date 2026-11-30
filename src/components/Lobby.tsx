"use client";

import { useEffect, useState } from "react";
import {
  DURATIONS,
  durationLabel,
  type AuthUser,
  type Profile,
  type RoomState,
} from "@/lib/protocol";
import { sound } from "@/lib/sound";
import { AvatarPicker } from "./AvatarPicker";
import { SfxButton } from "./SfxButton";
import { SoundToggle } from "./SoundToggle";

export function Lobby({
  room,
  selfId,
  isHost,
  authUser,
  onRenameAccount,
  onUpdateProfile,
  onSetDuration,
  onStart,
  onLeave,
}: {
  room: RoomState;
  selfId: string | null;
  isHost: boolean;
  authUser: AuthUser | null;
  onRenameAccount: (displayName: string) => void;
  onUpdateProfile: (profile: Profile) => void;
  onSetDuration: (duration: number) => void;
  onStart: () => void;
  onLeave: () => void;
}) {
  const self = room.players.find((player) => player.id === selfId);
  const [name, setName] = useState(self?.name ?? "");
  const [copied, setCopied] = useState(false);
  const [startRequested, setStartRequested] = useState(false);

  const starting = room.phase === "starting";
  const editingDisabled = room.phase !== "lobby";

  useEffect(() => {
    setName(self?.name ?? "");
  }, [self?.name]);

  useEffect(() => {
    if (authUser?.displayName) setName(authUser.displayName);
  }, [authUser?.displayName]);

  useEffect(() => {
    if (room.phase === "lobby") setStartRequested(false);
  }, [room.phase]);

  useEffect(() => {
    if (!startRequested) return;
    const timer = window.setTimeout(() => setStartRequested(false), 6000);
    return () => window.clearTimeout(timer);
  }, [startRequested]);

  if (!self) return null;

  const slots = Array.from({ length: room.maxPlayers }, (_, index) => {
    const slot = index + 1;
    return room.players.find((player) => player.slot === slot) ?? null;
  });

  const saveName = () => {
    const nextName = name.trim() || self.name;
    setName(nextName);
    if (nextName !== self.name) {
      if (authUser) onRenameAccount(nextName);
      else onUpdateProfile({ name: nextName, avatar: self.avatar });
    }
  };

  const handleAvatarChange = (avatar: string) => {
    const nextName = authUser?.displayName || name.trim() || self.name;
    onUpdateProfile({ name: nextName, avatar });
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(room.code);
    } catch {
      const helper = document.createElement("textarea");
      helper.value = room.code;
      helper.style.position = "fixed";
      helper.style.opacity = "0";
      document.body.appendChild(helper);
      helper.select();
      document.execCommand("copy");
      document.body.removeChild(helper);
    }
    setCopied(true);
    sound.notify();
    window.setTimeout(() => setCopied(false), 1800);
  };

  const handleStart = () => {
    if (!isHost || starting || startRequested) return;
    setStartRequested(true);
    onStart();
  };

  const startDisabled = !isHost || starting || startRequested;
  const startLabel = starting
    ? `กำลังเริ่มเกม... ${room.countdown || ""}`.trim()
    : startRequested
      ? "กำลังเริ่มเกม..."
      : `เริ่มเกม • ${durationLabel(room.duration)}`;

  return (
    <main className="screen lobby-screen">
      <header className="topbar">
        <div className="brand">
          <span className="brand-badge" aria-hidden="true">
            🐣
          </span>
          <span className="brand-text">
            Animal <em>Typing</em>
          </span>
        </div>
        <div className="topbar-actions">
          <span className="status-pill status-open">
            <span className="status-dot" />
            ห้อง {room.code}
          </span>
          <SoundToggle />
          <SfxButton className="btn btn-small btn-ghost" onClick={onLeave}>
            ออกจากห้อง
          </SfxButton>
        </div>
      </header>

      <div className="lobby-grid">
        <section className="lobby-main glass-card">
          <div className="lobby-heading">
            <div>
              <span className="card-kicker">ห้องรอ</span>
              <h1>มาเตรียมตัวกันก่อน</h1>
              <p>เลือกอวาตาร์ ตั้งชื่อเล่น แล้วรอ Host กดเริ่มเกม</p>
            </div>
            <span className="player-count">
              {room.players.length}/{room.maxPlayers} คน
            </span>
          </div>

          <div className="players-grid">
            {slots.map((player, index) => (
              <div
                key={index}
                className={`player-card ${player ? "is-filled" : "is-empty"} ${
                  player?.id === selfId ? "is-self" : ""
                }`.trim()}
              >
                {player ? (
                  <>
                    <div className="player-card-top">
                      <span className="player-avatar" aria-hidden="true">
                        {player.avatar}
                      </span>
                      <div className="player-badges">
                        {player.isHost && (
                          <span className="badge badge-host">👑 Host</span>
                        )}
                        {player.id === selfId && (
                          <span className="badge badge-self">คุณ</span>
                        )}
                      </div>
                    </div>
                    <strong className="player-name">{player.name}</strong>
                    <span className="player-ready">
                      <span className="ready-dot" /> พร้อมแล้ว
                    </span>
                  </>
                ) : (
                  <>
                    <span className="empty-avatar" aria-hidden="true">
                      ＋
                    </span>
                    <strong>ช่องที่ {index + 1}</strong>
                    <span className="empty-text">รอผู้เล่น...</span>
                  </>
                )}
              </div>
            ))}
          </div>

          <div className="profile-editor">
            <div className="section-heading">
              <div>
                <span className="card-kicker">โปรไฟล์ของคุณ</span>
                <h2>ปรับแต่งก่อนลงสนาม</h2>
              </div>
              {editingDisabled && (
                <span className="field-hint">แก้ไขไม่ได้ระหว่างเริ่มเกม</span>
              )}
            </div>
            <div className="profile-editor-grid">
              <div className="profile-name-field">
                <label className="field-label" htmlFor="lobby-name">
                  {authUser ? "ชื่อที่แสดงในบัญชี" : "ชื่อเล่น"}
                </label>
                <input
                  id="lobby-name"
                  className="text-input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  onBlur={saveName}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.currentTarget.blur();
                    }
                  }}
                  maxLength={16}
                  disabled={editingDisabled}
                  autoComplete="off"
                  spellCheck={false}
                />
              </div>
              <div className="profile-avatar-field">
                <span className="field-label">อวาตาร์</span>
                <AvatarPicker
                  value={self.avatar}
                  onChange={handleAvatarChange}
                  disabled={editingDisabled}
                  compact
                />
              </div>
            </div>
          </div>
        </section>

        <aside className="lobby-side">
          <section className="code-card glass-card">
            <span className="card-kicker">รหัสห้อง</span>
            <div className="code-display" aria-label={`รหัสห้อง ${room.code}`}>
              {room.code.split("").map((digit, index) => (
                <span key={index} className="code-digit">
                  {digit}
                </span>
              ))}
            </div>
            <SfxButton className="btn btn-copy btn-block" onClick={handleCopy}>
              {copied ? "✅ คัดลอกแล้ว!" : "📋 คัดลอกรหัสห้อง"}
            </SfxButton>
            <p className="code-note">แชร์รหัสนี้ให้เพื่อนสูงสุด 4 คน</p>
          </section>

          <section className="control-card glass-card">
            <div className="section-heading">
              <div>
                <span className="card-kicker">ตั้งค่าเกม</span>
                <h2>เวลาในการเล่น</h2>
              </div>
              {isHost && <span className="badge badge-host">Host</span>}
            </div>

            <div className="duration-options" role="group" aria-label="เวลาเกม">
              {DURATIONS.map((duration) => (
                <button
                  key={duration}
                  type="button"
                  className={`duration-btn ${
                    room.duration === duration ? "is-active" : ""
                  }`.trim()}
                  disabled={!isHost || starting}
                  aria-pressed={room.duration === duration}
                  onClick={() => {
                    sound.click();
                    onSetDuration(duration);
                  }}
                >
                  <strong>{duration / 60}</strong>
                  <span>นาที</span>
                </button>
              ))}
            </div>

            {isHost ? (
              <>
                <SfxButton
                  className="btn btn-primary btn-start btn-block"
                  disabled={startDisabled}
                  aria-busy={starting || startRequested}
                  onClick={handleStart}
                >
                  {starting || startRequested ? (
                    <>
                      <span className="spinner" aria-hidden="true" />
                      {startLabel}
                    </>
                  ) : (
                    <>
                      <span aria-hidden="true">🚀</span>
                      {startLabel}
                    </>
                  )}
                </SfxButton>
                <p className="control-note">
                  เฉพาะ Host เท่านั้นที่กดเริ่มเกมได้
                </p>
              </>
            ) : (
              <div className="waiting-card">
                <div className="waiting-emoji" aria-hidden="true">
                  {starting ? "⏳" : "🐥"}
                </div>
                <strong>
                  {starting
                    ? `กำลังเริ่มเกม... ${room.countdown || ""}`.trim()
                    : "รอ Host เริ่มเกม"}
                </strong>
                <span>
                  {starting
                    ? "เตรียมนิ้วให้พร้อม!"
                    : `Host เลือกเวลาไว้ ${durationLabel(room.duration)}`}
                </span>
                {!starting && (
                  <div className="waiting-dots" aria-hidden="true">
                    <span />
                    <span />
                    <span />
                  </div>
                )}
              </div>
            )}
          </section>

          <section className="tips-card glass-card">
            <span className="tips-icon" aria-hidden="true">
              💡
            </span>
            <div>
              <strong>เคล็ดลับ</strong>
              <p>
                พิมพ์คำบนป้ายเหนือหัวสัตว์ให้ตรงทุกตัวอักษร
                เก็บคอมโบต่อเนื่องเพื่อได้คะแนนโบนัส
              </p>
            </div>
          </section>
        </aside>
      </div>

      {starting && (
        <div className="starting-banner" role="status" aria-live="assertive">
          <span className="starting-banner-icon" aria-hidden="true">
            🏁
          </span>
          <div>
            <strong>กำลังเริ่มเกม...</strong>
            <span>เกมจะเริ่มในอีก {room.countdown} วินาที</span>
          </div>
          <div className="starting-countdown" aria-hidden="true">
            {room.countdown}
          </div>
        </div>
      )}
    </main>
  );
}
