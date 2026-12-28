# Calendar sync

An Apps Script in the club's Google account that keeps two Google calendars and the app's calendar the same. It runs
every 5 minutes and uses no AI.

| | Officers' calendar | Members' calendar |
|---|---|---|
| Who sees it | People you share it with | Anyone with its link |
| What the app puts there | Title, time, place and notes | Title, time and place, never our notes |
| What the agent adds by itself | Its other events | General meetings on a date in the club's schedule |

The agent runs both calendars. Events it makes from outside email go to the officers' calendar, never straight to the
public one. Officers can change an event's calendar on the app's Calendar page if the agent gets it wrong.

## What it's allowed to do

It asks for permission to manage events on calendars this account owns (`calendar.events.owned`), and to make new
calendars (`calendar.app.created`). The first covers every calendar the account owns. Our code only uses the two below.

It never invites anyone, and tells Google not to send notices. People who turned on notifications for the calendar in
their own Google settings may still get those.

## Set up

First, deploy the app with the database updated and `CALENDAR_SYNC_SECRET` set in Vercel. Make a new secret with
`openssl rand -hex 32`; don't reuse another one.

Signed in to https://script.google.com as the account that owns the members' calendar:

1. **New project**, and name it "Operations calendar sync".
2. **Project Settings** (gear): turn on **Show "appsscript.json" manifest file in editor**.
3. On the same page, under **Script Properties**, add:
   - `SECRET`: the same value as `CALENDAR_SYNC_SECRET`
   - `MEMBERS_CALENDAR`: its Calendar ID. In Google Calendar: **Settings**, pick the calendar, **Integrate calendar**.
   - `OFFICERS_CALENDAR`: only if you already have one. Without it, `setup` makes "Thinking Machines Officers".
4. **Editor** (`< >`): replace everything in `Code.gs` and `appsscript.json` with the files from this folder. Save.
5. Pick `setup` in the toolbar's function menu, press **Run**, and approve the permissions.
6. In Google Calendar, share "Thinking Machines Officers" with the officers. Don't make it public.

## How changes travel

- Title, time and place go both ways. If both sides changed one event, the edit in Google wins.
- Deleting an event in Google deletes it in the app, and the agent is told not to add it again. Taking it back out of
  Google's trash brings it back.
- An event only counts as deleted if Google says so, never because it's missing from a list.
- The app doesn't change the description of an event a person made in Google.
- The agent can't delete an event a person put on the members' calendar.

## Good to know

- It covers one week back to four months ahead.
- A repeating event shows up as separate events, one per date.
- Private events, and invitations from other people, aren't copied into the app.
- Anyone who can open the script project can read `SECRET`. Keep it in the club account and don't share it.
- To stop: run `stop`.
