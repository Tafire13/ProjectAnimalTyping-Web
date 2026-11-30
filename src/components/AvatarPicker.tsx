"use client";

import { AVATARS } from "@/lib/protocol";
import { sound } from "@/lib/sound";

export function AvatarPicker({
  value,
  onChange,
  disabled = false,
  compact = false,
  label = "เลือกอวาตาร์",
}: {
  value: string;
  onChange: (avatar: string) => void;
  disabled?: boolean;
  compact?: boolean;
  label?: string;
}) {
  return (
    <div
      className={`avatar-picker ${compact ? "avatar-picker-compact" : ""}`.trim()}
      role="group"
      aria-label={label}
    >
      {AVATARS.map((avatar) => (
        <button
          key={avatar}
          type="button"
          className={`avatar-option ${value === avatar ? "is-selected" : ""}`.trim()}
          aria-label={`อวาตาร์ ${avatar}`}
          aria-pressed={value === avatar}
          disabled={disabled}
          onClick={() => {
            sound.click();
            onChange(avatar);
          }}
        >
          {avatar}
        </button>
      ))}
    </div>
  );
}
