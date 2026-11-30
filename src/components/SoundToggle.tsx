"use client";

import { useEffect, useState } from "react";
import { sound } from "@/lib/sound";
import { SfxButton } from "./SfxButton";

export function SoundToggle({ className = "" }: { className?: string }) {
  const [muted, setMuted] = useState(false);

  useEffect(() => {
    setMuted(sound.isMuted);
  }, []);

  return (
    <SfxButton
      className={`sound-toggle ${className}`.trim()}
      aria-label={muted ? "เปิดเสียงเอฟเฟกต์" : "ปิดเสียงเอฟเฟกต์"}
      title={muted ? "เปิดเสียงเอฟเฟกต์" : "ปิดเสียงเอฟเฟกต์"}
      onClick={() => {
        sound.unlock();
        setMuted(sound.toggleMuted());
      }}
    >
      <span aria-hidden="true">{muted ? "🔇" : "🔊"}</span>
    </SfxButton>
  );
}
