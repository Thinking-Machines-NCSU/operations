/**
 * Keeps the club's two Google calendars and the operations app the same. The app decides what changes; this script reads
 * the calendars, passes them on, and carries out what the app answers. Nobody is ever invited or emailed.
 *
 * Setup steps are in README.md next to this file. Script Properties it needs:
 *   SECRET            same value as CALENDAR_SYNC_SECRET in the app
 *   MEMBERS_CALENDAR  the calendar id of the calendar members subscribe to
 *   OFFICERS_CALENDAR optional; without it, setup makes a new private calendar
 *   APP_URL           optional; defaults to the production app
 */
const DEFAULT_APP_URL = 'https://operations-five-steel.vercel.app/ops/api/calendar';
const API = 'https://www.googleapis.com/calendar/v3/calendars';
const DAY = 86400 * 1000;
/** Which events are read: from a week ago to four months ahead. */
const PAST = 7 * DAY;
const AHEAD = 120 * DAY;
const TIME_BUDGET_MS = 4 * 60 * 1000;

/** Run this once by hand. Makes the officers' calendar if there isn't one, syncs, and turns on the 5-minute timer. */
function setup() {
  if (!property_('SECRET')) throw new Error('Set the SECRET script property (same value as CALENDAR_SYNC_SECRET in the app).');
  const members = property_('MEMBERS_CALENDAR');
  if (!members) throw new Error('Set the MEMBERS_CALENDAR script property. In Google Calendar: Settings, the calendar, Integrate calendar, Calendar ID.');
  const role = events_(members, 1).accessRole;
  if (role !== 'owner') throw new Error('This account does not own the members calendar. Run this as the account that owns it.');
  if (!property_('OFFICERS_CALENDAR')) {
    const made = google_('post', API, { summary: 'Thinking Machines Officers', timeZone: 'America/New_York' });
    PropertiesService.getScriptProperties().setProperty('OFFICERS_CALENDAR', made.id);
    console.log('Made the calendar "Thinking Machines Officers". Share it with the officers in Google Calendar.');
  }
  PropertiesService.getScriptProperties().deleteProperty('SEEN');
  syncCalendars();
  stop();
  ScriptApp.newTrigger('syncCalendars').timeBased().everyMinutes(5).create();
  console.log('Done. Syncing both calendars every 5 minutes.');
}

/** Run this to stop syncing. */
function stop() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}

/** Runs every 5 minutes. Safe to repeat: the app compares, and each event has a fixed id. */
function syncCalendars() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // The previous run is still going.
  const started = Date.now();
  try {
    const ids = { officersId: property_('OFFICERS_CALENDAR'), membersId: property_('MEMBERS_CALENDAR') };
    if (!ids.officersId || !ids.membersId) throw new Error('Run setup first.');
    const calendars = [ids.officersId, ids.membersId].map((id) => ({ id, events: read_(id) }));
    const seen = digest_(JSON.stringify(calendars));
    const isNew = seen !== property_('SEEN');
    let push = app_(isNew ? { type: 'sync', ...ids, calendars } : { type: 'check', ...ids }).push;
    if (isNew) PropertiesService.getScriptProperties().setProperty('SEEN', seen);
    // Moving an event takes two rounds: off the one calendar, then onto the other.
    for (let round = 0; push.length && round < 6 && Date.now() - started < TIME_BUDGET_MS; round++) {
      const results = push.map(carryOut_).filter(Boolean);
      if (!results.length) return; // All failed. The next run tries again.
      push = app_({ type: 'pushed', ...ids, results }).push;
    }
  } finally {
    lock.releaseLock();
  }
}

// --- Reading -----------------------------------------------------------------------------------

function events_(id, max, pageToken) {
  const now = Date.now();
  const day = Math.floor(now / DAY) * DAY; // Whole days, so the list only changes when the calendar does.
  return google_('get', url_(id) + '?singleEvents=true&showDeleted=true&maxResults=' + max
    + '&timeMin=' + encodeURIComponent(new Date(day - PAST).toISOString()) + '&timeMax=' + encodeURIComponent(new Date(day + AHEAD).toISOString())
    + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
}

function read_(id) {
  const out = [];
  let pageToken = '';
  do {
    const page = events_(id, 2500, pageToken);
    (page.items || []).forEach((e) => {
      if (e.status === 'cancelled') return out.push({ id: e.id, status: 'cancelled' });
      // Invitations from other people, birthdays and private events stay out of the app.
      if (!e.organizer || !e.organizer.self || (e.eventType && e.eventType !== 'default') || e.visibility === 'private' || e.visibility === 'confidential' || !e.start || !e.end) return;
      out.push({
        id: e.id, status: 'confirmed', title: (e.summary || '').slice(0, 500), start: when_(e.start), end: when_(e.end), location: (e.location || '').slice(0, 500),
        description: (e.description || '').slice(0, 8000), url: e.htmlLink, created: e.created, creator: (e.creator && (e.creator.displayName || e.creator.email)) || '',
      });
    });
    pageToken = page.nextPageToken || '';
  } while (pageToken);
  return out;
}

const when_ = (t) => (t.date ? { date: t.date } : { dateTime: t.dateTime });

// --- Writing -----------------------------------------------------------------------------------

/** Makes one change. Returns what to tell the app, or null if it failed: the app asks again next time. */
function carryOut_(p) {
  const event = url_(p.calendarId) + '/' + encodeURIComponent(p.eventId);
  const quiet = '?sendUpdates=none';
  try {
    if (p.action === 'delete') {
      google_('delete', event + quiet, null, [404, 410]);
    } else if (p.exists) {
      if (!google_('patch', event + quiet, p.body, [404])) google_('post', url_(p.calendarId) + quiet, { ...p.body, id: p.eventId });
    } else if (!google_('post', url_(p.calendarId) + quiet, { ...p.body, id: p.eventId }, [409])) {
      // It's there already, maybe in the trash: an earlier run got this far.
      google_('patch', event + quiet, p.body);
    }
    return { itemId: p.itemId, calendarId: p.calendarId, eventId: p.eventId, action: p.action, content: p.content };
  } catch (e) {
    console.error(p.action + ' ' + p.eventId + ': ' + e.message);
    return null;
  }
}

// --- Requests ----------------------------------------------------------------------------------

function property_(name) {
  return (PropertiesService.getScriptProperties().getProperty(name) || '').trim();
}
const url_ = (calendarId) => API + '/' + encodeURIComponent(calendarId) + '/events';
const digest_ = (s) => Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, s, Utilities.Charset.UTF_8));

/** Calls the operations app. */
function app_(body) {
  const res = UrlFetchApp.fetch(property_('APP_URL') || DEFAULT_APP_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + property_('SECRET') },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
    followRedirects: false, // Never carry the secret to another address.
  });
  if (res.getResponseCode() !== 200) throw new Error('The app answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

/** Calls Google Calendar. Every change here is safe to repeat. An answer listed in `fine` returns null instead of failing. */
function google_(method, url, body, fine) {
  for (let attempt = 0; ; attempt++) {
    const res = UrlFetchApp.fetch(url, {
      method, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true,
      ...(body ? { contentType: 'application/json', payload: JSON.stringify(body) } : {}),
    });
    const code = res.getResponseCode();
    const text = res.getContentText();
    if (code >= 200 && code < 300) return text ? JSON.parse(text) : {};
    if (fine && fine.includes(code)) return null;
    if ((code === 429 || code >= 500 || (code === 403 && /rateLimit/i.test(text))) && attempt < 3) {
      Utilities.sleep(1000 * Math.pow(2, attempt));
      continue;
    }
    throw new Error('Google answered ' + code + ': ' + text.slice(0, 300));
  }
}
