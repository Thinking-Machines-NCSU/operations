"use client";
import { useFormStatus } from "react-dom";

/** Submit button that disables itself while the form is being sent, so a double click submits once. */
export function SubmitButton({ children, pendingText, className, formAction, name, value }: {
  children: string; pendingText: string; className?: string;
  /** For a form with more than one button. */
  formAction?: (form: FormData) => Promise<void>;
  name?: string; value?: string;
}) {
  const { pending } = useFormStatus();
  return <button type="submit" name={name} value={value} formAction={formAction} className={className} disabled={pending}>{pending ? pendingText : children}</button>;
}
