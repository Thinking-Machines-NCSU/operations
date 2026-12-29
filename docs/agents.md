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

Migration `0010_personal_agents` has to be applied before the code that uses it goes live.

## How it's built

`apps/web/lib/mcp`: `auth.ts` checks the token, `read.ts` and `write.ts` do the work, `server.ts` lists the tools and tells agents how the club organizes things. A token made for an agent only works at the address above, never for the app itself.
