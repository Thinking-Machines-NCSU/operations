/** How the club plans a meeting. Every agent gets this when it plans one, so they all come out alike. */
export const MEETING_GUIDE = `# How we plan a meeting

Not on the page, because the app keeps track of them
- Topic: a few words, like "Engrams". Not a sentence.
- Lead: who runs it, by the names in club_overview.
- Date, time and room.
- Tasks: anything someone has to do, before or after. Always real tasks with this meeting set, so they can be assigned, finished and noticed when late. Never a to-do list on the page.

The page, in markdown, with these sections in this order
1. ## Agenda: a table with the columns Time, Type and Description. One row per thing, in order: a time like 6:45-7:15, a short name like Workshop, and what happens with who does it. Rows don't overlap or run past the end.
2. ## What we're covering: the ideas and why they matter to members, with links to the docs, papers and slides.
3. ## Notes: open questions before. Afterwards, what happened, what was decided and what to do differently.
Add other sections if a meeting needs them. Use ### inside a section, short bullets, and no HTML. The app reads the agenda from its section, so keep that name.

How to do it
- First read the club's docs on the topic and the last meeting or two, so it fits what's been covered and follows the same shape.
- Plan with what you know. Leave out a name, time or room you weren't told or couldn't find, and tell the officer what's missing. Never make one up.
- A new meeting starts with the usual tasks. Assign the ones whose owner you know, and delete the ones it doesn't need.
- Change only the part you were asked about. Other officers and their agents write here too.
- If a decision or fact matters beyond this meeting, remember it as well.

Officer meetings (kind: officers)
- These are the officers' own. They have no agenda table, topic or usual tasks.
- What to talk about is a list, not part of the page: add_topic adds to it, and whatever isn't ticked moves on to the next officer meeting by itself.
- The page has ## Takeaways: what was decided and learned, in short bullets.
- Next steps are tasks with the meeting set, each with an owner and a due date.
- If it was recorded, read_transcript has what everyone said. Take the takeaways and next steps from there, and only what was really agreed: an idea someone floated isn't a decision. Ask the officer when it isn't clear who said they'd do something.`;
