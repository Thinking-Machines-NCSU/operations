# Meeting bot

Records the club's online meetings on Discord, with everyone's knowledge. It's started by hand with the **Meeting bot** job in GitHub Actions.

1. `run_on_vcl.py` reserves a VCL machine, copies the bot there, runs it, and ends the reservation.
2. `record.mjs` waits up to 10 minutes for someone to be in the voice channel, says in its chat that it's recording, and saves each person separately (`tracks.mjs`). It leaves when everyone else has left for a minute, or after an hour.
3. The audio is deleted. Turning it into a transcript comes next.

If it can't post that it's recording, it doesn't record. In the voice channel the bot's role needs View Channel, Connect and Send Messages.

A push that changes the bot only checks that it could record: it doesn't join or post. The job's log is public, so it never prints names or what was said.

The GitHub environment `vcl` holds `VCL_TOKEN` and `VCL_SSH_KEY`, which belong to the officer whose VCL account it uses, and `DISCORD_BOT_TOKEN`. Swap the first two when that officer graduates.
