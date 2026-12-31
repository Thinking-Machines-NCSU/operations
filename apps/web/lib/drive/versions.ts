import { driveSections } from "@operations/core";
import { and, gt, isNull, lte, or } from "drizzle-orm";

// A doc's sections are kept for every version we have: `since` when that version was saved, `until` when the next one
// replaced it. The version that's current has no `until`.

/** What to select of a section. Its `since` is when the doc was last changed as of that version. */
export const sectionColumns = {
  id: driveSections.id, fileId: driveSections.fileId, position: driveSections.position, heading: driveSections.heading, text: driveSections.text, since: driveSections.since,
};
export const currentText = isNull(driveSections.until);
/** As docs read at a moment. Live, that's now. */
export const textAt = (at: Date) => and(lte(driveSections.since, at), or(currentText, gt(driveSections.until, at)));
