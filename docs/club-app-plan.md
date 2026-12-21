# Club app plan (Thinking Machines @ NC State)

Draft, 2026-12-18.

## Goal

A shared app where officers see and finish club work. It grows into the hub for every club tool: Google Docs planners, Calendar, email, Discord, Instagram, LinkedIn, the website, and Linktree.

The first version does one thing: messages in Discord #officers become club tasks on a shared board.

Zach's personal Workspace stays separate. Later it can pull in the club tasks assigned to Zach.

## Decisions

| Topic | Choice | Why |
|---|---|---|
| Code | New repo, ideally in a club GitHub org | Future officers can own it after current officers graduate |
| Sign-in | GitHub (member of the org's `officers` team) by default; Discord (Officer role in the club server) for officers without GitHub | The club email is an @ncsu.edu alias, so no club-owned Google Cloud project. Access is managed where the club already manages people |
| Hosting | New Vercel project + new Supabase project (free plans) | Club data stays apart from personal data and is easy to hand over |
| Stack | Same as Workspace: Next.js, Drizzle, Postgres, TypeScript | Lets us copy proven code |
| First feature | Discord #officers → club tasks | The bot already reads the channel |

## How the club works (the app's defaults come from this)

- General meeting every Thursday. Officer meeting two days before, on Tuesday. Work is due at the officer meeting.
- So a task with no date gets "due at the next officer meeting" (the next Tuesday).
- Roles: President, Researcher (4), Treasurer (1), Content Creator (3), Marketing/Outreach (1), Events (1).

## Version 1 scope

1. **Sign-in.** Supabase Auth with GitHub or Discord. At sign-in, the app checks GitHub team membership (`read:org`) or the Discord Officer role (`guilds.members.read`) with the user's own token. Membership is re-checked by signing in again after 7 days; deactivating an officer in the app blocks them immediately.
2. **Officers.** A row is created on first sign-in, holding name, GitHub and/or Discord ids, roles, and an admin flag. The Discord id lets the bot match names and mentions. Admins set roles in the app (`npm run officer` until then).
3. **Discord capture.** Copy the poller from Workspace (`apps/web/app/api/collect/discord/route.ts`, `lib/discord.ts`). It reads #officers every 10 minutes and saves new messages as pending captures.
4. **Triage.** Copy the triage core from Workspace (`packages/core/src/triage.ts`) and change the prompt for club work:
   - Is this a task, a decision, an event, or nothing?
   - Who owns it? Use a name or @mention first, then the role ("can someone book the room" → Events).
   - When is it due? Use the date in the message, otherwise the next officer meeting.
   Suggestions go to an inbox. Any officer can accept, edit, or dismiss one. Nothing is assigned without a person approving it.
5. **Board.** Open tasks grouped by role, with a "due Tuesday" view for the officer meeting. Every task links back to its Discord message. Officers can also add tasks by hand.
6. **Undo log.** Keep Workspace's agent action log so every change the bot makes can be seen and reversed.

## Model: NC State VCL batch runs

Decided 2026-12-18. VCL support confirmed the API key, boot-time services, internet access, reservation timeouts, and acceptable use. Custom imaging is the one part not proven yet.

How a run works:
1. Vercel saves new captures as `pending` all day. Nothing calls a model on Vercel.
2. On a schedule, a Vercel route reserves a VCL machine through the VCL API.
3. On boot, a worker on the machine pulls pending jobs from the club app over HTTPS, runs the local model, posts the results back, and ends its own reservation.
4. Suggestions appear in the inbox for officers to review.

Details:
- **Schedule:** one run a day, at midnight or early morning.
- **Model size:** we have access to L40S GPUs (48 GB of video memory), so mid-size open models fit.
- **Budget:** $5 a month at most. If spending gets anywhere near that, the design is wrong.
- **VCL may not be permanent.** Keep the model host swappable so moving to another provider later is cheap.
- **Worker API:** the worker authenticates with its own token. It can only read pending jobs and write results.
- **On-demand work:** waits for the next run. Revisit if that gets in the way.
- **If imaging fails:** the worker installs Ollama and downloads the model on every run. That is slower (several GB per run) but works. A custom image removes that step.
- Triage still goes through the `TriageModel` interface, so an API model can be swapped in later without other changes.

## Not in version 1

Email, Calendar, Docs, Instagram, LinkedIn, website, Linktree, the Tuesday agenda draft, and deadline reminders. Each one becomes its own connector later.

## Before building

- [ ] Create a club GitHub org (or choose the repo owner).
- [x] Vercel and Supabase accounts on the club email.
- [ ] Create the GitHub OAuth app (org-owned) and the Discord OAuth redirect; turn both providers on in Supabase.
- [ ] Get the officer list: name, NC State email, role(s), Discord user id.
- [x] VCL: API key, boot service, internet access, timeouts, and acceptable use confirmed.
- [ ] VCL: prove that we can build and reserve a custom image with Ollama and the model baked in.

## Build order

1. Repo, Vercel project, Supabase project, GitHub/Discord sign-in.
2. Schema: officers, tasks, captures, agent actions. Migrations.
3. Board UI and manual task entry.
4. Discord poller (copy from Workspace), pointed at #officers.
5. Club triage prompt and the suggestion inbox.
6. VCL worker: job API, reservation route, boot script, scheduled runs.
7. Test with real #officers messages, then invite the officers.
