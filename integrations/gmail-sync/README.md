# Gmail sync

An Apps Script in the club's Google account that copies the club's email to the app, and sends or drafts the replies
officers approve there. Every minute it posts new mail to `POST /ops/api/gmail` and picks up approved replies.

## What it's allowed to do

It asks for two Gmail permissions: read mail (`gmail.readonly`), and manage drafts and send (`gmail.compose`).

**It could send email.** Google has no permission that allows drafts but not sending. What stops it is our code, not
Google: the only place that sends or drafts is `sendReply_`, for a reply an officer clicked on in the app. It can't
delete, move, label or mark mail as read. The AI model never has access to Gmail.

## Set up

First, deploy the app with the database updated and `GMAIL_SYNC_SECRET` set in Vercel. Make a new secret with
`openssl rand -hex 32`; don't reuse the Drive one.

Signed in to https://script.google.com as the club account:

1. **New project**, and name it "Operations Gmail sync". Keep it separate from the Drive one.
2. **Project Settings** (gear): turn on **Show "appsscript.json" manifest file in editor**.
3. On the same page, under **Script Properties**, add:
   - `SECRET`: the same value as `GMAIL_SYNC_SECRET`
   - `CLUB_ADDRESSES`: other addresses that reach this inbox, like the club's ncsu.edu alias, separated by commas.
     Without it, "copy everyone" could copy the club itself.
4. **Editor** (`< >`): replace everything in `Code.gs` and `appsscript.json` with the files from this folder. Save.
5. Pick `setup` in the toolbar's function menu, press **Run**, and approve the permissions.

The log ends with `Done. Watching ... every minute.` Only mail from then on is copied.

## Import older mail

1. Under **Script Properties**, set `IMPORT_FROM` and `IMPORT_TO` to the first and last day, like `2026-08-17`.
2. Run `importMail` once. If it doesn't finish in 4 minutes, the timer goes on with it. The log says when it's done.

It's safe to run again: mail the app already has isn't saved twice.

## What isn't copied

- Spam, trash, promotions, social and drafts. Mail someone moves out of spam or promotions is copied then.
- Sign-in codes, password resets, security alerts and sign-in links. The whole email is skipped, and the app checks
  again. It goes by wording, so it can skip a harmless email or miss an unusual one. The script's log (**Executions**)
  names the sender and time of each one it skips. Skipped mail is still in Gmail.
- Number codes in emails about a room, booking or ticket. The email is kept and only the code is hidden.
- Lines with a password, key or card number, and links that sign someone in. These are cut out of the email.
  Links to join a Zoom, Meet, Teams or Webex call are kept, with their passcode.
- Attachments (only their names), quoted history and signatures, and anything past 8,000 characters.

## Who counts as the club

Only mail sent from this Gmail account. All other mail is "outside", even from an officer's own address, because a From
line can be faked. A forward the club sends is outside too, since the words are someone else's. While the agent handles
outside mail, the app's code lets it add tasks, events, memories, notes and reply drafts, but not delete, reassign,
finish or reword what's there. Discord and Drive news from the same minutes is handled separately, so it isn't limited.

## Replies

- An approved reply goes out on the next check, usually within a minute. If the script doesn't pick it up within an
  hour, the approval lapses and the page says so.
- Each approval is tried once. If Gmail's answer never arrives, the page says "Check Gmail" and nothing is retried.
- Replies come from the account's default "Send mail as" address, shown on the page.

## Good to know

- Anyone who can open the script project can read `SECRET` and all club mail. Keep the project in the club account and
  don't share it.
- Google allows about 90 minutes of timer runs a day, shared with the Drive script. After 45 minutes this script checks
  every 5 minutes until the next day.
- If runs are missed, the next one catches up. If Google has forgotten that far back, it lists the missed mail by date.
- To stop: run `stop`. Approved replies stop going out too.
