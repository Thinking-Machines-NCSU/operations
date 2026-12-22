"use client";
import { useFormStatus } from "react-dom";

/** Submit button that disables itself while the form is being sent, so a double click submits once. */
export function SubmitButton({ children, pendingText, className }: { children: string; pendingText: string; className?: string }) {
  const { pending } = useFormStatus();
  return <button type="submit" className={className} disabled={pending}>{pending ? pendingText : children}</button>;
}
