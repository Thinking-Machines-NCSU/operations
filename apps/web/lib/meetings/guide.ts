/** How the club plans a meeting. Every agent gets this when it plans one, so they all come out alike. */
export const MEETING_GUIDE = `# How we plan a meeting

What goes where
- Topic: a few words, like "Engrams". Not a sentence.
- Lead: who runs it, by the names in club_overview.
- Agenda: what happens, in order. One row per thing, with its time ("6:45-7:15"), a short title ("Workshop"), who does it, and a detail only if the title isn't enough. Rows shouldn't overlap or run past the end of the meeting.
- Tasks: anything someone has to do before or after. Always real tasks under the meeting, never lines in the notes, so they can be assigned, finished and noticed when late.
- Notes: everything else, in markdown. Before: what we're covering and why, links to docs and slides, open questions. After: what happened, what was decided, what to do differently. Use ## headings and short bullets.

How to do it
- Read the club's docs on the topic and the last meeting or two first, so it fits what's been covered and follows the same shape.
- Plan with what you know. Leave out a name, time or room you weren't told or couldn't find, and tell the officer what's missing. Never make one up.
- A new meeting starts with the usual tasks. Assign the ones you know the owner of, and delete the ones it doesn't need.
- Change only the part you were asked about. Other officers and their agents write here too.
- If you learn a decision or a fact that matters beyond this meeting, remember it as well.`;
