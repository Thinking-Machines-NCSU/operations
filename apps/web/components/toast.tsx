"use client";
import { createContext, useCallback, useContext, useState, useTransition, type ReactNode } from "react";

type Message = { text: string; undo?: () => Promise<void> };
const ToastContext = createContext<(m: Message) => void>(() => {});
export const useToast = () => useContext(ToastContext);

/** One short message at the bottom of the screen. It stays until dismissed, so there's always time to undo. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, start] = useTransition();
  const show = useCallback((m: Message) => setMessage(m), []);
  const undo = (m: Message) => start(async () => {
    try {
      await m.undo?.();
      setMessage(null);
    } catch {
      setMessage({ ...m, text: "That didn't work. Try again." });
    }
  });
  return (
    <ToastContext value={show}>
      {children}
      <div className="toast-area" aria-live="polite">
        {message && (
          <div className="toast">
            <span>{message.text}</span>
            {message.undo && <button type="button" disabled={pending} onClick={() => undo(message)}>{pending ? "Undoing…" : "Undo"}</button>}
            <button type="button" aria-label="Dismiss" onClick={() => setMessage(null)}>×</button>
          </div>
        )}
      </div>
    </ToastContext>
  );
}
