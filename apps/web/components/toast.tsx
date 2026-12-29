"use client";
import { createContext, useCallback, useContext, useState, type ReactNode } from "react";

type Message = { text: string; undo?: () => Promise<void> };
const ToastContext = createContext<(m: Message) => void>(() => {});
export const useToast = () => useContext(ToastContext);

/** One short message at the bottom of the screen. It stays until dismissed, so there's always time to undo. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState<Message | null>(null);
  const [pending, setPending] = useState(false);
  const show = useCallback((m: Message) => setMessage(m), []);
  // A newer message may have replaced this one by the time it's undone.
  const undo = async (m: Message) => {
    setPending(true);
    try {
      await m.undo?.();
      setMessage((now) => (now === m ? null : now));
    } catch {
      setMessage({ ...m, text: "That didn't work. Try again." });
    } finally {
      setPending(false);
    }
  };
  return (
    <ToastContext value={show}>
      {children}
      <div className="toast-area" aria-live="polite">
        {message && (
          <div className="toast">
            <span>{message.text}</span>
            {message.undo && <button type="button" disabled={pending} onClick={() => void undo(message)}>{pending ? "Undoing…" : "Undo"}</button>}
            <button type="button" aria-label="Dismiss" onClick={() => setMessage(null)}>×</button>
          </div>
        )}
      </div>
    </ToastContext>
  );
}
