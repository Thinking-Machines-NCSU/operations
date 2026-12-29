# GitHub events

The club's GitHub organization tells the app when something happens: pushes, pull requests, issues and releases, in every repo except this one. The app saves who did it and what they wrote about it, never the code. For the club's agent it's background: it's in the daily brief and in search, but never wakes the agent and can't change items on its own. Bots are left out. Issues and pull requests from people who aren't in the organization are saved but marked, because GitHub can't tell club members from strangers, and DeepSeek can't change existing items because of them. Adding members to the organization avoids that.

## Setup (once, by an organization owner)

1. Make a secret: `openssl rand -hex 32`
2. In Vercel, add it to the operations project as `GITHUB_WEBHOOK_SECRET` (Production), then redeploy.
3. In GitHub, open the organization's Settings → Webhooks → Add webhook:
   - Payload URL: `https://www.thinkingmachinesncsu.org/ops/api/github`
   - Content type: `application/json`
   - Secret: the same one
   - Let me select individual events: Pushes, Pull requests, Issues, Releases

GitHub sends a test right away. A green check under Recent Deliveries means it works. If the app was down, redeliver missed events from there; nothing is saved twice.

## Nightly summaries

Around 3 am, the agent's model reads what changed in up to 5 repos (private ones too) and writes 2 or 3 sentences about each. One call per repo, however many pushes. It stops for the month once the agent's key has spent $4. The code goes to the model through OpenRouter, so members should know their repos are read. Files that look like secrets, data and pictures are never opened.

1. As an organization owner, make a fine-grained token (GitHub → Settings → Developer settings): resource owner is the organization, all repositories, only **Contents: Read-only**. Note when it expires.
2. In Vercel (Production), add it as `GITHUB_READ_TOKEN`, and a new `openssl rand -hex 32` as `CRON_SECRET`. Redeploy.
3. To try it, use Run next to the job under the project's Settings → Cron Jobs.
