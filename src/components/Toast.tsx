"use client";

import type { ToastState } from "@/hooks/useGameSocket";

export function Toast({
  toast,
  onClose,
}: {
  toast: ToastState | null;
  onClose: () => void;
}) {
  if (!toast) return null;

  return (
    <div
      key={toast.id}
      className={`toast toast-${toast.tone}`}
      role="status"
      aria-live="polite"
    >
      <span className="toast-icon" aria-hidden="true">
        {toast.tone === "error" ? "⚠️" : "✅"}
      </span>
      <span className="toast-message">{toast.message}</span>
      <button
        type="button"
        className="toast-close"
        onClick={onClose}
        aria-label="ปิดข้อความ"
      >
        ×
      </button>
    </div>
  );
}
