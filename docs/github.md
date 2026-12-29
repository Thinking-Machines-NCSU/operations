# GitHub events

The club's GitHub organization tells the app when something happens: pushes, pull requests, issues and releases, in every repo except this one. The app saves who did it and what they wrote about it, never the code. Left out: bots, and issues or pull requests from people outside the organization who aren't officers.

## Setup (once, by an organization owner)

1. Make a secret: `openssl rand -hex 32`
2. In Vercel, add it to the operations project as `GITHUB_WEBHOOK_SECRET` (Production), then redeploy.
3. In GitHub, open the organization's Settings → Webhooks → Add webhook:
   - Payload URL: `https://www.thinkingmachinesncsu.org/ops/api/github`
   - Content type: `application/json`
   - Secret: the same one
   - Let me select individual events: Pushes, Pull requests, Issues, Releases

GitHub sends a test right away. A green check under Recent Deliveries means it works. If the app was down, redeliver missed events from there; nothing is saved twice.
