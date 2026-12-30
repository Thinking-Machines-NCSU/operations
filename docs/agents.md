# Connecting your own agent

Officers can connect Claude, ChatGPT or another agent that supports MCP with sign-in. It can read the club's Drive, messages, emails, tasks and calendar, and add or change tasks, events and memories. Its changes show up in the Timeline as "Zach + Claude". It can't send email or publish to members.

**Address:** `https://www.thinkingmachinesncsu.org/ops/api/mcp`

- **Claude:** Settings → Connectors → Add custom connector, paste the address, then Connect.
- **Claude Code:** `claude mcp add --transport http thinking-machines https://www.thinkingmachinesncsu.org/ops/api/mcp`, then `/mcp` to sign in.

Once a week the agent asks you to sign in to the app again, which confirms you're still an officer.

## Setup (once)

In Supabase, Authentication → OAuth Server:

1. Turn on the OAuth server and dynamic client registration.
2. Set the authorization path so the full address is `https://www.thinkingmachinesncsu.org/ops/oauth/consent`.

## How it's built

`apps/web/lib/mcp`: `auth.ts` checks the token, `read.ts` and `write.ts` do the work, `server.ts` lists the tools and tells agents how the club organizes things. A token made for an agent only works at the address above, never for the app itself.

## Vector search and comparing runs

On Test runs, **Search** picks how a run looks things up. **Both together** (`lib/agent/together.ts`) merges word matches and meaning matches, and lets the agent set dates, types, order and how many. Those options are for narrowing down when it's sure; the words alone search everything. If nothing fits, or only weak matches do, it's told nothing was found. Without words, it lists everything from a person, place or time, newest first.

To follow a lead, the agent reads a ref (`lib/agent/trail.ts`): a message with what's around it in the same channel, email thread, GitHub repo or Drive file. A link to a file in the club's Drive is shown with the file's name, and reading the link opens it. Every search and read counts toward its limit of 4 per wake-up, or 10 in a daily review.

**Play it back day by day** on a run's page (`lib/wakeups.ts`) shows each wake-up as a conversation, and whether each lookup was cited afterwards.

The run's page lists everything each search found: what went to the model, what was left out, and why. The other choices use one kind alone, or replay the dates twice to compare them. The app's chat and officers' own agents still use word search.

`lib/agent/meaning.ts` sends each doc section, message and item once to OpenAI's `text-embedding-3-small` through OpenRouter, with passwords and keys taken out, and keeps the numbers in the `embeddings` table (pgvector). Long runs pause before Vercel's five-minute limit and go on while their page is open.
