"use client";

import { useState, type FormEvent } from "react";
import { SfxButton } from "./SfxButton";

export function AuthPanel({
  connected,
  error,
  onClose,
  onLogin,
  onRegister,
}: {
  connected: boolean;
  error: string | null;
  onClose: () => void;
  onLogin: (displayName: string, password: string) => void;
  onRegister: (displayName: string, password: string) => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("register");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [localError, setLocalError] = useState<string | null>(null);

  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setLocalError(null);
    const name = displayName.trim();
    if (name.length < 2) {
      setLocalError("ชื่อที่แสดงต้องมีอย่างน้อย 2 ตัวอักษร");
      return;
    }
    if (password.length < 8) {
      setLocalError("รหัสผ่านต้องมีอย่างน้อย 8 ตัวอักษร");
      return;
    }
    if (mode === "register" && password !== confirmPassword) {
      setLocalError("รหัสผ่านที่ยืนยันไม่ตรงกัน");
      return;
    }
    if (mode === "register") onRegister(name, password);
    else onLogin(name, password);
  };

  return (
    <div className="ranked-overlay" role="dialog" aria-modal="true" aria-labelledby="auth-title">
      <section className="ranked-card auth-card glass-card">
        <div className="ranked-heading">
          <div>
            <span className="card-kicker">ใช้แรงก์และบันทึกอันดับ</span>
            <h2 id="auth-title">{mode === "register" ? "สมัครบัญชี" : "เข้าสู่ระบบ"}</h2>
          </div>
          <SfxButton className="ranked-close" aria-label="ปิด" onClick={onClose}>✕</SfxButton>
        </div>
        <p className="auth-description">
          Rank ต้องเข้าสู่ระบบก่อน ชื่อที่แสดงจะใช้เป็นชื่อผู้เล่นในแมตช์แข่งขัน
        </p>
        <div className="ranked-tabs">
          <button className={mode === "register" ? "is-active" : ""} onClick={() => { setMode("register"); setLocalError(null); }}>สมัครบัญชี</button>
          <button className={mode === "login" ? "is-active" : ""} onClick={() => { setMode("login"); setLocalError(null); }}>เข้าสู่ระบบ</button>
        </div>
        <form className="auth-form" onSubmit={submit}>
          <label htmlFor="auth-display-name">ชื่อที่แสดงในเกม</label>
          <input
            id="auth-display-name"
            className="text-input"
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value.slice(0, 16))}
            autoComplete="username"
            maxLength={16}
            required
          />
          <label htmlFor="auth-password">รหัสผ่าน</label>
          <input
            id="auth-password"
            className="text-input"
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            maxLength={128}
            required
          />
          {mode === "register" && (
            <>
              <label htmlFor="auth-confirm-password">ยืนยันรหัสผ่าน</label>
              <input
                id="auth-confirm-password"
                className="text-input"
                type="password"
                value={confirmPassword}
                onChange={(event) => setConfirmPassword(event.target.value)}
                autoComplete="new-password"
                maxLength={128}
                required
              />
            </>
          )}
          {(localError || error) && <p className="field-error">{localError || error}</p>}
          <SfxButton className="btn btn-primary btn-block" type="submit" disabled={!connected}>
            {!connected ? "กำลังเชื่อมต่อ..." : mode === "register" ? "สมัครแล้วเข้า Ranked" : "เข้าสู่ระบบ"}
          </SfxButton>
          <p className="auth-hint">ชื่อที่แสดงต้องไม่ซ้ำกัน • รหัสผ่านอย่างน้อย 8 ตัวอักษร</p>
        </form>
      </section>
    </div>
  );
}
