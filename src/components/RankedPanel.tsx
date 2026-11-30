"use client";

import { useEffect, useState } from "react";
import type {
  Profile,
  RankedLeaderboardEntry,
  RankedSize,
  RankedStatus,
} from "@/lib/protocol";
import { SfxButton } from "./SfxButton";

const MODES: Array<{ size: RankedSize; label: string; subtitle: string }> = [
  { size: 2, label: "ดวล 2 คน", subtitle: "วัดฝีมือแบบตัวต่อตัว" },
  { size: 3, label: "แข่ง 3 คน", subtitle: "ประชันสามผู้เล่น" },
  { size: 4, label: "แข่ง 4 คน", subtitle: "สนามเต็ม สี่ผู้เล่น" },
];

export function RankedPanel({
  initialView = "search",
  profile,
  connected,
  status,
  leaderboard,
  onClose,
  onSearch,
  onCancel,
  onStatus,
  onConfirm,
  onLeaderboard,
}: {
  initialView?: "search" | "rank";
  profile: Profile;
  connected: boolean;
  status: RankedStatus;
  leaderboard: {
    size: RankedSize;
    entries: RankedLeaderboardEntry[];
    self: { rating: number; played: number; tier: string };
  } | null;
  onClose: () => void;
  onSearch: (size: RankedSize, profile: Profile) => void;
  onCancel: () => void;
  onStatus: () => void;
  onConfirm: (matchId: string, accept: boolean) => void;
  onLeaderboard: (size: RankedSize) => void;
}) {
  const [view, setView] = useState<"search" | "rank">(initialView);
  const [size, setSize] = useState<RankedSize>(2);
  const [now, setNow] = useState(Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (status.kind !== "searching" && status.kind !== "confirm" && status.kind !== "creating") return;
    onStatus();
    const timer = window.setInterval(onStatus, 1000);
    return () => window.clearInterval(timer);
  }, [status.kind, status.kind === "confirm" ? status.matchId : "", onStatus]);

  useEffect(() => {
    onLeaderboard(size);
  }, [size, onLeaderboard]);

  const selectedMode = status.kind === "searching" || status.kind === "confirm" || status.kind === "creating"
    ? status.size
    : size;
  const selectedBoard = leaderboard?.size === selectedMode ? leaderboard : null;
  const elapsed = status.kind === "searching"
    ? Math.max(0, Math.floor((now - status.queuedAt) / 1000))
    : 0;
  const confirmSeconds = status.kind === "confirm"
    ? Math.max(0, Math.ceil((status.deadlineAt - now) / 1000))
    : 0;

  return (
    <div className="ranked-overlay" role="dialog" aria-modal="true" aria-labelledby="ranked-title">
      <section className="ranked-card glass-card">
        <div className="ranked-heading">
          <div>
            <span className="card-kicker">โหมดแข่งขัน</span>
            <h2 id="ranked-title">Ranked Match</h2>
          </div>
          <SfxButton className="ranked-close" aria-label="ปิด" onClick={onClose} disabled={status.kind === "creating" || status.kind === "matched"}>✕</SfxButton>
        </div>

        <div className="ranked-tabs">
          <button className={view === "search" ? "is-active" : ""} onClick={() => setView("search")}>ค้นหาแมตช์</button>
          <button className={view === "rank" ? "is-active" : ""} onClick={() => setView("rank")}>ดูอันดับ</button>
        </div>

        <div className="ranked-modes" aria-label="เลือกหมวดแรงก์">
          {MODES.map((mode) => (
            <button
              key={mode.size}
              className={`ranked-mode ${selectedMode === mode.size ? "is-selected" : ""}`}
              onClick={() => setSize(mode.size)}
              disabled={status.kind === "searching" || status.kind === "confirm" || status.kind === "creating"}
              aria-pressed={selectedMode === mode.size}
            >
              <strong>{mode.label}</strong>
              <small>{mode.subtitle}</small>
            </button>
          ))}
        </div>

        {view === "search" ? (
          <div className="ranked-content">
            <div className="ranked-current-rank">
              <span>แรงก์ {MODES.find((mode) => mode.size === selectedMode)?.label}</span>
              <strong>{selectedBoard?.self.tier ?? "มือใหม่"}</strong>
              <small>{selectedBoard?.self.rating ?? 600} คะแนนแรงก์</small>
            </div>

            {status.kind === "searching" ? (
              <div className="ranked-state-box">
                <span className="ranked-pulse" aria-hidden="true">🔎</span>
                <strong>กำลังค้นหาผู้เล่น...</strong>
                <span>ค้นหามาแล้ว {formatElapsed(elapsed)}</span>
                <SfxButton className="btn btn-secondary btn-block" onClick={onCancel}>ยกเลิกคิว</SfxButton>
              </div>
            ) : status.kind === "confirm" ? (
              <div className="ranked-state-box">
                <span className="ranked-pulse" aria-hidden="true">🎉</span>
                <strong>พบคู่แข่งแล้ว! ยืนยันภายใน {confirmSeconds} วินาที</strong>
                <div className="ranked-match-players">
                  {status.players.map((player, index) => (
                    <span key={`${player.name}-${index}`} className={player.accepted ? "is-accepted" : ""}>
                      {player.avatar} {player.name} {player.accepted ? "✓" : "…"}
                    </span>
                  ))}
                </div>
                <div className="ranked-confirm-actions">
                  <SfxButton className="btn btn-primary" onClick={() => onConfirm(status.matchId, true)}>ยืนยันเข้าแมตช์</SfxButton>
                  <SfxButton className="btn btn-secondary" onClick={() => onConfirm(status.matchId, false)}>ไม่เข้า / ยกเลิก</SfxButton>
                </div>
              </div>
            ) : status.kind === "matched" ? (
              <div className="ranked-state-box">
                <span className="ranked-pulse" aria-hidden="true">🐾</span>
                <strong>จับคู่สำเร็จ กำลังเข้าห้องแข่งขัน...</strong>
              </div>
            ) : status.kind === "creating" ? (
              <div className="ranked-state-box">
                <span className="ranked-pulse" aria-hidden="true">🏁</span>
                <strong>ทุกคนยืนยันแล้ว กำลังเตรียมห้องแข่งขัน...</strong>
              </div>
            ) : (
              <div className="ranked-state-box">
                <strong>พร้อมลงสนามหรือยัง {profile.name || "นักพิมพ์"}?</strong>
                <span>เมื่อเจอผู้เล่น ทุกคนต้องกดยืนยันก่อนเริ่มเกม</span>
                <SfxButton
                  className="btn btn-primary btn-block"
                  disabled={!connected}
                  onClick={() => onSearch(size, profile)}
                >
                  {connected ? "ค้นหาแมตช์" : "กำลังเชื่อมต่อ..."}
                </SfxButton>
              </div>
            )}
            <p className="ranked-note">แรงก์แต่ละขนาดห้องแยกกัน คะแนนจะปรับตามผลแข่งและความสูสีของผู้เล่น ระบบใช้คะแนนฝีมือแยกเพื่อช่วยจับคู่ให้ใกล้เคียงกัน</p>
          </div>
        ) : (
          <div className="ranked-content">
            <div className="ranked-current-rank">
              <span>อันดับของหมวด {MODES.find((mode) => mode.size === selectedMode)?.label}</span>
              <strong>{selectedBoard?.self.tier ?? "มือใหม่"}</strong>
              <small>{selectedBoard?.self.rating ?? 600} คะแนน • เล่นแล้ว {selectedBoard?.self.played ?? 0} แมตช์</small>
            </div>
            <div className="ranked-tiers">
              <span><b>มือใหม่</b><small>ต่ำกว่า 800</small></span>
              <span><b>เริ่มพิมพ์ได้</b><small>800–999</small></span>
              <span><b>เกรียนคีย์บอร์ด</b><small>1,000–1,199</small></span>
              <span><b>นิ้วเทพ</b><small>1,200–1,399</small></span>
              <span><b>จอมยุทธ์คำศัพท์</b><small>1,400–1,599</small></span>
              <span><b>ปรมาจารย์นักพิมพ์</b><small>1,600–1,799</small></span>
              <span><b>ตำนานคีย์บอร์ด</b><small>1,800+</small></span>
            </div>
            <div className="ranked-leaderboard">
              <div className="ranked-list-heading"><strong>ตารางอันดับ • {MODES.find((mode) => mode.size === selectedMode)?.label}</strong><small>อันดับสูงสุด 50 คน</small></div>
              {selectedBoard?.entries.length ? selectedBoard.entries.map((entry, index) => (
                <div className="ranked-rank-row" key={`${entry.name}-${index}`}>
                  <span className="ranked-position">{index + 1}</span>
                  <span className="ranked-rank-avatar">{entry.avatar}</span>
                  <strong>{entry.name}</strong>
                  <small>{entry.rating} คะแนน</small>
                </div>
              )) : <p className="ranked-empty">ยังไม่มีผลจัดอันดับในหมวดนี้</p>}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}

function formatElapsed(seconds: number): string {
  const minutes = Math.floor(seconds / 60);
  const remainder = seconds % 60;
  return `${minutes}:${String(remainder).padStart(2, "0")} นาที`;
}
