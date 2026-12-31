# Drive sync

An Apps Script in the club's Google account that watches the Thinking Machines folder and everything inside it.
Every 5 minutes it sends new activity, comments and the text of changed files to `POST /ops/api/drive`.
It has read-only access to Drive.

## Set up

The app must be deployed first, with `DRIVE_SYNC_SECRET` set in Vercel (make one with `openssl rand -hex 32`).

Signed in to https://script.google.com as the club account:

1. **New project**, and name it "Operations Drive sync".
2. **Project Settings** (gear): turn on **Show "appsscript.json" manifest file in editor**.
3. On the same page, under **Script Properties**, add:
   - `FOLDER`: the link to the Thinking Machines folder
   - `SECRET`: the same value as `DRIVE_SYNC_SECRET`
4. **Editor** (`< >`): replace everything in `Code.gs` and `appsscript.json` with the files from this folder. Save.
5. Pick `setup` in the toolbar's function menu, press **Run**, and approve the permissions.

The log ends with `Done. Watching "..." every 5 minutes.` Files show up at `/ops/drive`. A folder with more than 25 docs
takes a few checks to copy fully.

## Check what Google kept of the past

Run `checkHistory` once. It only reads Drive and writes a summary to the log: how many old versions there are, and how
many of the days people edited a doc have one. It starts at August 1, or at the `HISTORY_FROM` script property.

## Bring in the past

Run `importHistory` once, after `checkHistory` looks right. It copies the older versions Google kept, and older comments and
moves, so a test run sees each doc as it was that day. If it runs out of time, or Google asks it to slow down, it
goes on by itself until the log says `Done.` If Google refuses for most of a day, it stops with an error; run it again then.
Days Google has no version from show the last one before them.

## Good to know

- Anyone who can open the script project can read `SECRET`. Keep the project in the club account and don't share it.
- Sections about logins, accounts or billing are removed before the text leaves Google, and checked again by the app.
  This goes by headings and wording, so it can miss a password with no label. Keep logins out of these docs.
- Text is copied from Docs, Slides, text files and the first sheet of a spreadsheet. For other files (images, PDFs),
  only names and activity.
- The script checks every 5 minutes, but the agent hears about changes only after the whole folder has been quiet for
  30 minutes, or 2 hours after the first change if people are still working. That wait is set in the app, not here.
- Files outside the folder aren't seen, even if a doc links to them.
- Google's log doesn't name who did something. The app shows a name for edits, new files and comments, not for moves,
  renames or deletes.
- To stop: run `stop`. If a run fails, Google emails the club account, and the next run catches up.
