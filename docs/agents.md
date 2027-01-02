# Connecting your own agent

Officers can connect Claude, ChatGPT or another agent that supports MCP with sign-in. It can read the club's Drive, messages, emails, tasks and calendar, and plan meetings, and add or change tasks, events and memories. Its changes show up in the Timeline as "Zach + Claude". It can write drafts, and send an email reply when the officer tells it to. It can't publish to members.

**Address:** `https://www.thinkingmachinesncsu.org/ops/api/mcp`

- **Claude:** Settings → Connectors → Add custom connector, paste the address, then Connect.
- **Claude Code:** `claude mcp add --transport http thinking-machines https://www.thinkingmachinesncsu.org/ops/api/mcp`, then `/mcp` to sign in.

Once a week the agent asks you to sign in to the app again, which confirms you're still an officer.

An officer can sign in with GitHub and Discord both. After signing in with one, they're asked once to connect the other (`/account`). If that one already had a profile, the two are merged into the older one (`apps/web/lib/accounts.ts`).

## Setup (once)

In Supabase, Authentication → OAuth Server:

1. Turn on the OAuth server and dynamic client registration.
2. Set the authorization path so the full address is `https://www.thinkingmachinesncsu.org/ops/oauth/consent`.

## How it's built

`apps/web/lib/mcp`: `auth.ts` checks the token, `read.ts` and `write.ts` do the work, `server.ts` lists the tools and tells agents how the club organizes things. A token made for an agent only works at the address above, never for the app itself.

## Meetings

A meeting is a calendar event plus a row in `meetings`: its topic, who leads it, and its page in markdown. It uses the event's ref (`e12`). Work for it is ordinary tasks with `meeting_id` set.

- `lib/meetings/plan.ts`: reads the agenda out of the page, says what's not ready, and lists the usual tasks. `guide.ts` is how the club plans meetings, given to every agent.
- `lib/meetings/store.ts`: every change, from the app or an agent. It refuses a save over someone else's, and refuses logins. `meeting_edits` keeps how each part was before, so it can be put back.
- `/api/meetings`: what the page in the app uses. `lib/meetings/view.ts` has the shapes.
- `components/meeting`: the page officers edit. `markdown.ts` turns it into a document and back, and leaves every block nobody touched exactly as it was written. It opens for any event with a page, from Home, Calendar or `/meetings`. `/meetings/<ref>` opens it too.
- `/meetings/import`: brings the club doc's schedule and weekly plans in, for an admin to check first. After that the app has the real copy.

Officers' own meetings (`kind: officers`) have a list of things to talk about instead of an agenda (`lib/meetings/topics.ts`). An open topic belongs to no meeting, so it moves on by itself until someone ticks it.

Online meetings can be recorded by the bot in `integrations/meeting-bot`. It sends each person's words to `/api/recordings` as they finish saying them. `lib/meetings/recordings.ts` has them written out and files them under the planned meeting nearest in time, or a new one. Only the words are kept. Agents read them with `read_transcript`.

## Drafts

An email reply, Discord post or Instagram caption is a row in `reply_drafts` on the task it's for. A task has at most one open draft.

- `lib/drafts/store.ts`: every change, from the app or an agent. Saving and sending need the version that was shown, which covers the text and who it goes to. When a reply has really been sent, its task is done.
- `lib/gmail/replies.ts`: the Gmail script's side. An approval lapses after an hour, a reply is handed out once, and one that may have been sent is never tried again.
- `send_draft` is only for agents officers connect themselves (`sends` in `createClubServer`). The app's chat and the club's agent read strangers' email with a model of our own, so they can only write drafts.
- The Discord bot can only read, so officers post those themselves and mark them posted.

## Vector search and comparing runs

On Test runs, **Search** picks how a run looks things up. **Both together** (`lib/agent/together.ts`) merges word matches and meaning matches, and lets the agent set dates, types, order and how many. Those options are for narrowing down when it's sure; the words alone search everything. If nothing fits, or only weak matches do, it's told nothing was found. Without words, it lists everything from a person, place or time, newest first.

To follow a lead, the agent reads a ref (`lib/agent/trail.ts`): a message with what's around it in the same channel, email thread, GitHub repo or Drive file. A link to a file in the club's Drive is shown with the file's name, and reading the link opens it. Every search and read counts toward its limit of 4 per wake-up, or 10 in a daily review.

**Play it back day by day** on a run's page (`lib/wakeups.ts`) shows each wake-up as a conversation, and whether each lookup was cited afterwards.

The run's page lists everything each search found: what went to the model, what was left out, and why. The other choices use one kind alone, or replay the dates twice to compare them. The app's chat and officers' own agents still use word search.

`lib/agent/meaning.ts` sends each doc section, message and item once to OpenAI's `text-embedding-3-small` through OpenRouter, with passwords and keys taken out, and keeps the numbers in the `embeddings` table (pgvector). Long runs pause before Vercel's five-minute limit and go on while their page is open.

## Test runs

Admins' agents also get `list_test_runs` and `read_test_run`, to look into what the club's agent was given, thought and did in a test run. Other officers' agents don't see them.
