"use client";

import { useEffect, useRef, useState } from "react";
import type { ConnectionState } from "@/hooks/useGameSocket";
import {
  AVATARS,
  type AuthUser,
  type Profile,
  type RankedLeaderboardEntry,
  type RankedSize,
  type RankedStatus,
} from "@/lib/protocol";
import { sound } from "@/lib/sound";
import { AvatarPicker } from "./AvatarPicker";
import { SfxButton } from "./SfxButton";
import { SoundToggle } from "./SoundToggle";
import { RankedPanel } from "./RankedPanel";
import { AuthPanel } from "./AuthPanel";

const PROFILE_KEY = "animal-typing-profile";

export function MainMenu({
  connection,
  onCreate,
  onJoin,
  onRetry,
  rankedStatus,
  rankedLeaderboard,
  onRankedSearch,
  onRankedCancel,
  onRankedStatus,
  onRankedConfirm,
  onRankedLeaderboard,
  authUser,
  authError,
  onRegister,
  onLogin,
  onLogout,
  onRenameAccount,
}: {
  connection: ConnectionState;
  onCreate: (profile: Profile) => void;
  onJoin: (code: string, profile: Profile) => void;
  onRetry: () => void;
  rankedStatus: RankedStatus;
  rankedLeaderboard: {
    size: RankedSize;
    entries: RankedLeaderboardEntry[];
    self: { rating: number; played: number; tier: string };
  } | null;
  onRankedSearch: (size: RankedSize, profile: Profile) => void;
  onRankedCancel: () => void;
  onRankedStatus: () => void;
  onRankedConfirm: (matchId: string, accept: boolean) => void;
  onRankedLeaderboard: (size: RankedSize) => void;
  authUser: AuthUser | null;
  authError: string | null;
  onRegister: (displayName: string, password: string) => void;
  onLogin: (displayName: string, password: string) => void;
  onLogout: () => void;
  onRenameAccount: (displayName: string) => void;
}) {
  const [name, setName] = useState("");
  const [avatar, setAvatar] = useState<string>(AVATARS[0]);
  const [mode, setMode] = useState<"create" | "join">("create");
  const [code, setCode] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);
  const [rankedView, setRankedView] = useState<"search" | "rank" | null>(null);
  const codeRef = useRef<HTMLInputElement>(null);

  const online = connection === "open";

  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(PROFILE_KEY);
      if (!raw) return;
      const saved = JSON.parse(raw) as Partial<Profile>;
      if (typeof saved.name === "string") setName(saved.name);
      if (
        typeof saved.avatar === "string" &&
        (AVATARS as readonly string[]).includes(saved.avatar)
      ) {
        setAvatar(saved.avatar);
      }
    } catch {
      // Ignore malformed local storage.
    }
  }, []);

  useEffect(() => {
    if (authUser?.displayName) setName(authUser.displayName);
  }, [authUser?.displayName]);

  useEffect(() => {
    if (mode !== "join") return;
    const timer = window.setTimeout(() => codeRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [mode]);

  const persistProfile = (profile: Profile) => {
    try {
      window.localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    } catch {
      // Local storage can be unavailable in private mode.
    }
  };

  const currentProfile = (): Profile => ({
    name: name.trim(),
    avatar,
  });

  const handleCreate = () => {
    setLocalError(null);
    const profile = currentProfile();
    persistProfile(profile);
    onCreate(profile);
  };

  const handleJoin = () => {
    if (code.length !== 4) {
      setLocalError("กรอกรหัสห้อง 4 หลักให้ครบก่อนนะ");
      sound.error();
      return;
    }
    setLocalError(null);
    const profile = currentProfile();
    persistProfile(profile);
    onJoin(code, profile);
  };

  const statusText =
    connection === "open"
      ? "ออนไลน์"
      : connection === "connecting"
        ? "กำลังเชื่อมต่อ..."
        : "ออฟไลน์";

  return (
    <main className="screen menu-screen">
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
          <span className={`status-pill status-${connection}`}>
            <span className="status-dot" />
            {statusText}
          </span>
          <SoundToggle />
        </div>
      </header>

      <div className="menu-layout">
        <section className="hero-copy">
          <span className="eyebrow">เกมพิมพ์คำศัพท์สัตว์สุดน่ารัก</span>
          <h1>
            พิมพ์ให้ไว
            <span>แย่งสัตว์ให้ทัน!</span>
          </h1>
          <p className="hero-description">
            สัตว์จะเดินผ่านหน้าจอพร้อมคำศัพท์ พิมพ์คำให้ตรงก่อนเพื่อน
            เก็บคะแนนให้มากที่สุดแล้วคว้าแชมป์ไปเลย
          </p>

          <div className="feature-chips">
            <span>👥 1–4 คน</span>
            <span>⚡ ซิงก์เรียลไทม์</span>
            <span>🔊 เสียงเอฟเฟกต์</span>
          </div>

          <div className="hero-mascots" aria-hidden="true">
            <div className="mascot mascot-chick">
              <span className="mascot-bubble">chick</span>
              <span className="mascot-sprite mascot-sprite-chick" />
            </div>
            <div className="mascot mascot-goose">
              <span className="mascot-bubble">goose</span>
              <span className="mascot-sprite mascot-sprite-goose" />
            </div>
            <div className="mascot mascot-pig">
              <span className="mascot-bubble">pig</span>
              <span className="mascot-sprite mascot-sprite-pig" />
            </div>
          </div>

          <div className="howto">
            <div className="howto-step">
              <span>1</span>
              <div>
                <strong>สร้างหรือเข้าห้อง</strong>
                <small>แชร์รหัส 4 หลักให้เพื่อน</small>
              </div>
            </div>
            <div className="howto-step">
              <span>2</span>
              <div>
                <strong>Host กดเริ่มเกม</strong>
                <small>ทุกคนซิงก์พร้อมกัน</small>
              </div>
            </div>
            <div className="howto-step">
              <span>3</span>
              <div>
                <strong>พิมพ์คำบนสัตว์</strong>
                <small>คำแรกได้คะแนน!</small>
              </div>
            </div>
          </div>
        </section>

        <section className="menu-card glass-card">
          <div className="menu-card-heading">
            <div>
              <span className="card-kicker">พร้อมออกล่าแล้วหรือยัง?</span>
              <h2>เริ่มเล่นกันเลย</h2>
            </div>
            <span className="menu-card-emoji" aria-hidden="true">
              🌾
            </span>
          </div>

          <label className="field-label" htmlFor="player-name">
            ชื่อเล่นของคุณ
          </label>
          <input
            id="player-name"
            className="text-input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="ผู้เล่นสุดน่ารัก"
            maxLength={16}
            autoComplete="off"
            spellCheck={false}
          />

          <div className="field-label-row">
            <span className="field-label">อวาตาร์</span>
            <span className="field-hint">เลือกได้ 1 แบบ</span>
          </div>
          <AvatarPicker value={avatar} onChange={setAvatar} />

          <div className="profile-preview">
            <span className="profile-preview-avatar" aria-hidden="true">
              {avatar}
            </span>
            <div>
              <strong>{name.trim() || "ผู้เล่นสุดน่ารัก"}</strong>
              <small>พร้อมเข้าห้องแล้ว!</small>
            </div>
            <span className="profile-preview-spark" aria-hidden="true">
              ✨
            </span>
          </div>

          {authUser ? (
            <div className="account-status">
              <span>🔐 ล็อกอินเป็น <strong>{authUser.displayName}</strong></span>
              <div className="account-actions">
                {name.trim() && name.trim() !== authUser.displayName && (
                  <SfxButton
                    className="account-rename"
                    disabled={!online}
                    onClick={() => onRenameAccount(name.trim())}
                  >
                    บันทึกชื่อบัญชี
                  </SfxButton>
                )}
                <SfxButton className="account-logout" onClick={onLogout}>ออกจากระบบ</SfxButton>
              </div>
            </div>
          ) : (
            <p className="account-status account-hint">ต้องล็อกอินก่อนค้นหา Ranked และบันทึกอันดับ</p>
          )}
          {authUser && authError && <p className="field-error">{authError}</p>}

          <div className="menu-actions">
            <SfxButton
              className="btn btn-ranked btn-block"
              disabled={!online}
              onClick={() => setRankedView("search")}
            >
              <span aria-hidden="true">🏆</span>
              ค้นหา Ranked Match
            </SfxButton>
            <SfxButton
              className="btn btn-secondary btn-block"
              disabled={!online}
              onClick={() => setRankedView("rank")}
            >
              <span aria-hidden="true">📊</span>
              ดูอันดับและแรงก์
            </SfxButton>
            <SfxButton
              className="btn btn-primary btn-block"
              disabled={!online}
              onClick={handleCreate}
            >
              <span aria-hidden="true">👑</span>
              {online ? "สร้างห้องใหม่" : "กำลังเชื่อมต่อ..."}
            </SfxButton>
            <SfxButton
              className={`btn btn-secondary btn-block ${mode === "join" ? "is-active" : ""}`.trim()}
              disabled={!online}
              onClick={() => {
                setMode(mode === "join" ? "create" : "join");
                setLocalError(null);
              }}
            >
              <span aria-hidden="true">🔑</span>
              เข้าร่วมห้อง
            </SfxButton>
          </div>

          {mode === "join" && (
            <div className="join-box">
              <label className="field-label" htmlFor="room-code">
                รหัสห้อง 4 หลัก
              </label>
              <div className="join-row">
                <input
                  ref={codeRef}
                  id="room-code"
                  className="code-input"
                  value={code}
                  onChange={(event) => {
                    setCode(event.target.value.replace(/\D/g, "").slice(0, 4));
                    setLocalError(null);
                  }}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") handleJoin();
                  }}
                  inputMode="numeric"
                  pattern="[0-9]*"
                  placeholder="0000"
                  maxLength={4}
                  autoComplete="off"
                  aria-invalid={Boolean(localError)}
                />
                <SfxButton
                  className="btn btn-join"
                  disabled={!online}
                  onClick={handleJoin}
                >
                  เข้าห้อง
                </SfxButton>
              </div>
              {localError && <p className="field-error">{localError}</p>}
              <p className="join-note">
                ขอรหัสจากเพื่อนที่กดสร้างห้อง แล้วกรอกให้ครบ 4 หลัก
              </p>
            </div>
          )}

          {connection === "closed" && (
            <div className="connection-warning">
              <span>เชื่อมต่อเซิร์ฟเวอร์ไม่ได้</span>
              <SfxButton className="btn btn-small btn-ghost" onClick={onRetry}>
                ลองใหม่
              </SfxButton>
            </div>
          )}

          <p className="menu-footnote">
            เล่นได้สูงสุด 4 คน • เปิดหลายแท็บในเครื่องเดียวกันก็ทดสอบได้
          </p>
        </section>
      </div>

      <footer className="menu-footer">
        <span>🐾 Animal Typing — พิมพ์ไว ได้ใจสัตว์</span>
        <span>สร้างด้วย Next.js + WebSocket</span>
      </footer>
      {rankedView && !authUser && (
        <AuthPanel
          connected={online}
          error={authError}
          onClose={() => setRankedView(null)}
          onLogin={onLogin}
          onRegister={onRegister}
        />
      )}
      {rankedView && authUser && (
        <RankedPanel
          initialView={rankedView}
          profile={currentProfile()}
          connected={online}
          status={rankedStatus}
          leaderboard={rankedLeaderboard}
          onClose={() => {
            if (rankedStatus.kind === "searching" || rankedStatus.kind === "confirm") {
              onRankedCancel();
            }
            setRankedView(null);
          }}
          onSearch={(size, profile) => {
            persistProfile(profile);
            onRankedSearch(size, profile);
          }}
          onCancel={onRankedCancel}
          onStatus={onRankedStatus}
          onConfirm={onRankedConfirm}
          onLeaderboard={onRankedLeaderboard}
        />
      )}
    </main>
  );
}
