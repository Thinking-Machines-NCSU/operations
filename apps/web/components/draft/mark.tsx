import type { DraftMark } from "./data";

const SAYS: Record<DraftMark["status"], string | null> = {
  draft: "Draft ready", approved: "Sending", sending: "Sending", failed: "Not sent", unknown: "Check if it was sent", sent: null, drafted: null,
};

export const saysDraft = (mark: DraftMark | undefined) => mark !== undefined && SAYS[mark.status] !== null;

/** Says in a list that a task has something written for it. */
export function HasDraft({ mark }: { mark: DraftMark }) {
  return (
    <span className={`has-draft${mark.status === "failed" || mark.status === "unknown" ? " error" : ""}`}>
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" aria-hidden="true"><path d="M4 20l1-5L16 4l4 4L9 19z" /></svg>{SAYS[mark.status]}
    </span>
  );
}
