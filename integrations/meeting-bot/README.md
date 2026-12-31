# Meeting bot

Joins the club's online meetings on Discord and records them, with everyone's knowledge. So far this is only a test of whether a machine can do it.

On a Linux machine with Node 22.12 or newer, with someone in a voice channel:

```
npm install
node test-call.mjs <voice channel id>
```

It asks for the bot's token without showing it. The token is never saved. Recordings stay next to the script and aren't committed.
