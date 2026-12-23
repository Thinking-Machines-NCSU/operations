"use client";
import { useFormStatus } from "react-dom";

/** Submit button that disables itself while the form is being sent, so a double click submits once. */
export function SubmitButton({ children, pendingText, className, formAction }: {
  children: string; pendingText: string; className?: string;
  /** For a form with more than one button. */
  formAction?: (form: FormData) => Promise<void>;
}) {
  const { pending } = useFormStatus();
  return <button type="submit" formAction={formAction} className={className} disabled={pending}>{pending ? pendingText : children}</button>;
}
