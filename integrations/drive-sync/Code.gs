/**
 * Sends activity in the Thinking Machines Drive folder to the operations app. Read-only: it can't change Drive.
 *
 * Setup steps are in README.md next to this file. Script Properties it needs:
 *   FOLDER  link to (or id of) the Thinking Machines folder
 *   SECRET  same value as DRIVE_SYNC_SECRET in the app
 *   APP_URL optional; defaults to the production app
 */
const DEFAULT_APP_URL = 'https://operations-five-steel.vercel.app/ops/api/drive';
const FOLDER_TYPE = 'application/vnd.google-apps.folder';
const FILE_FIELDS = 'id,name,mimeType,webViewLink,createdTime,modifiedTime,owners(displayName),lastModifyingUser(displayName)';
/** Stop starting new work after this long. Google ends a run at 6 minutes. */
const TIME_BUDGET_MS = 4 * 60 * 1000;
/** When this run must stop waiting on Google. Every run loads the file anew, so this counts from its start. */
const RUN_ENDS = Date.now() + TIME_BUDGET_MS;
/** Google limits how fast old versions can be downloaded, so pause this long before each. */
const VERSION_PAUSE_MS = 1000;
/** How long importHistory stays away when Google refuses. Doubles each time nothing got through; 8 times is most of a day. */
const REFUSED_WAIT_MS = 5 * 60 * 1000;
const MAX_REFUSED = 8;
const MAX_TEXT = 1000000;

/** Run this once by hand. Checks the settings, turns on the 5-minute timer, and does the first sync. */
function setup() {
  const folder = google_('https://www.googleapis.com/drive/v3/files/' + folderId_() + '?supportsAllDrives=true&fields=name,mimeType');
  if (folder.mimeType !== FOLDER_TYPE) throw new Error('FOLDER must be a link to a folder, but "' + folder.name + '" is not one.');
  sync();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'sync')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sync').timeBased().everyMinutes(5).create();
  console.log('Done. Watching "' + folder.name + '" every 5 minutes.');
}

/** Run this to stop watching. */
function stop() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}

/** Runs every 5 minutes. The app remembers where the last check ended, so a missed run is caught up by the next one. */
function sync() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // The previous run is still going.
  try {
    const started = Date.now();
    const until = new Date(started).toISOString();
    const state = app_({ type: 'hello' });
    const events = readActivity_(state.since, until);

    // A moved folder changes files that have no activity of their own, so list everything again.
    const structure = events.some((e) => ['create', 'move', 'rename', 'delete', 'restore'].includes(e.action));
    if (state.walk || structure) {
      app_({ type: 'files', files: listFolder_(folderId_()), complete: true });
    } else {
      const ids = [...new Set(events.filter((e) => e.action === 'edit' && e.fileId).map((e) => e.fileId))];
      const files = ids.map(readFile_).filter(Boolean);
      if (files.length) app_({ type: 'files', files, complete: false });
    }

    const commented = [...new Set(events.filter((e) => e.action === 'comment' && e.fileId).map((e) => e.fileId))];
    const comments = commented.flatMap((id) => readComments_(id, state.since));
    const { needText } = app_({ type: 'activity', events, comments, until });

    let sent = 0;
    for (const file of needText) {
      if (Date.now() - started > TIME_BUDGET_MS) break; // The app asks again next time.
      sendText_(file);
      sent++;
    }
    console.log(events.length + ' events, ' + comments.length + ' comments, ' + sent + ' of ' + needText.length + ' changed files copied');
  } finally {
    lock.releaseLock();
  }
}

/**
 * Run this by hand to see how much of the folder's past Google still has. It only reads, and sends nothing to the app.
 * For each doc it compares the days people edited it with the days Google kept a version from.
 */
function checkHistory() {
  const since = property_('HISTORY_FROM') || '2026-08-01', started = Date.now();
  const day = (at) => Utilities.formatDate(new Date(at), 'America/New_York', 'yyyy-MM-dd');
  const edited = {};
  for (const e of readActivity_(since + 'T04:00:00Z', new Date().toISOString())) {
    if ((e.action === 'edit' || e.action === 'create') && e.fileId) (edited[e.fileId] = edited[e.fileId] || new Set()).add(day(e.at));
  }
  const docs = listFolder_(folderId_()).filter((f) => /google-apps\.(document|presentation|spreadsheet)$/.test(f.mimeType) && !/\(responses\)/i.test(f.name));
  const rows = [];
  let refused = 0, sample;
  for (const f of docs) {
    if (Date.now() - started > TIME_BUDGET_MS) break;
    let versions;
    try {
      versions = readVersions_(f.id);
    } catch (e) {
      if (e.retryable) throw e;
      refused++;
      continue;
    }
    const kept = new Set(versions.map((v) => day(v.modifiedTime))), days = [...(edited[f.id] || [])];
    rows.push({ name: f.name, versions: versions.length, days: days.length, kept: days.filter((d) => kept.has(d)).length });
    if (!sample && versions.length > 1 && /document$/.test(f.mimeType)) sample = { name: f.name, first: versions[0] };
  }
  const sum = (key) => rows.reduce((n, r) => n + r[key], 0);
  console.log('Checked ' + rows.length + ' of ' + docs.length + ' docs since ' + since + (refused ? ' (' + refused + ' refused)' : ''));
  console.log(sum('versions') + ' versions kept. Of ' + sum('days') + ' doc-days with edits, ' + sum('kept') + ' have a version from that day.');
  rows.filter((r) => r.days).sort((a, b) => (b.days - b.kept) - (a.days - a.kept) || b.days - a.days).slice(0, 15)
    .forEach((r) => console.log(r.name + ': edited on ' + r.days + ' days, versions from ' + r.kept + ' of them'));
  if (sample) {
    const link = (sample.first.exportLinks || {})['text/markdown'] || (sample.first.exportLinks || {})['text/plain'];
    console.log('Oldest version of "' + sample.name + '" (' + day(sample.first.modifiedTime) + '): '
      + (link ? 'opened, ' + fetch_(link).getContentText('UTF-8').length + ' characters' : 'no link to its text'));
  }
}

/**
 * Run this once by hand to copy the past into the app: the versions Google kept of each doc, and older comments and
 * moves. Goes back to August 1, or to the HISTORY_FROM script property, and takes one older version of each doc for
 * what it said then. If it runs out of time, it goes on by itself a minute later, or some minutes later if Google
 * asks it to slow down. Safe to run again.
 */
function importHistory() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(60 * 1000)) { // The regular check is busy.
    importAgain_(60 * 1000);
    console.log('The regular check is running. Starting by itself in a minute.');
    return;
  }
  const store = PropertiesService.getScriptProperties(), done = JSON.parse(store.getProperty('HISTORY_DONE') || '[]'), before = done.length;
  let sent = 0;
  try {
    importAgain_(0);
    const from = new Date((property_('HISTORY_FROM') || '2026-08-01') + 'T04:00:00Z').toISOString();
    const files = listFolder_(folderId_()).filter((f) => !/\(responses\)/i.test(f.name));
    const docs = files.filter((f) => VERSION_TYPES[f.mimeType] && !done.includes(f.id));
    const { files: saved } = app_({ type: 'history' });
    if (!done.includes('past')) {
      app_({ type: 'past', events: readActivity_(from, new Date().toISOString()), comments: files.flatMap((f) => readComments_(f.id, from)) });
      done.push('past');
      store.setProperty('HISTORY_DONE', JSON.stringify(done));
    }
    const outOfTime = () => Date.now() + VERSION_PAUSE_MS > RUN_ENDS;
    let left = docs.length;
    for (const f of docs) {
      if (outOfTime()) break;
      const all = readVersions_(f.id), first = all.filter((v) => v.modifiedTime < from).length - 1;
      let failed = 0, plain = 0, cut = false;
      for (const v of all.slice(Math.max(0, first))) {
        if ((saved[f.id] || []).includes(new Date(v.modifiedTime).toISOString())) continue;
        const links = v.exportLinks || {}, link = links[VERSION_TYPES[f.mimeType]] || links['text/plain'];
        if (!link) { failed++; continue; }
        if (!links[VERSION_TYPES[f.mimeType]]) plain++;
        if (outOfTime()) { cut = true; break; } // The app has the ones before this, so the next run skips them.
        Utilities.sleep(VERSION_PAUSE_MS);
        let text;
        try {
          text = fetch_(link).getContentText('UTF-8');
        } catch (e) {
          if (e.retryable) throw e;
          failed++;
          continue;
        }
        app_({ type: 'version', fileId: f.id, at: v.modifiedTime, by: (v.lastModifyingUser || {}).displayName,
          text: removePrivate_(text, f.mimeType === 'application/vnd.google-apps.presentation').slice(0, MAX_TEXT) });
        sent++;
      }
      if (cut) break;
      if (failed || plain) console.log(f.name + ': ' + failed + ' versions could not be read, ' + plain + ' came without headings');
      done.push(f.id);
      store.setProperty('HISTORY_DONE', JSON.stringify(done));
      left--;
    }
    if (left && !sent && done.length === before) throw Object.assign(new Error('Google was too slow'), { retryable: true });
    importAgain_(left ? 60 * 1000 : 0);
    store.deleteProperty('HISTORY_REFUSED');
    if (!left) store.deleteProperty('HISTORY_DONE');
    console.log(sent + ' versions copied. ' + (left ? left + ' docs left; going on by itself in a minute.' : 'Done.'));
  } catch (e) {
    if (!e.retryable) throw e;
    const refused = sent || done.length > before ? 0 : Number(property_('HISTORY_REFUSED')); // Times in a row that nothing got through.
    if (refused >= MAX_REFUSED) {
      store.deleteProperty('HISTORY_REFUSED');
      throw new Error('Stopped: nothing got through in ' + (refused + 1) + ' tries (' + e.message + '). What was copied is saved. Run importHistory again tomorrow.');
    }
    const wait = Math.max(REFUSED_WAIT_MS * Math.pow(2, refused), e.waitMs || 0);
    importAgain_(wait);
    store.setProperty('HISTORY_REFUSED', String(refused + 1));
    console.log(sent + ' versions copied, then a break: ' + e.message + '. Going on by itself in about ' + Math.ceil(wait / 60000) + ' minutes. Nothing for you to do.');
  } finally {
    lock.releaseLock();
  }
}

/** Runs importHistory again after a wait, or not at all if 0. Replaces any earlier timer for it, so there is never more than one. */
function importAgain_(wait) {
  ScriptApp.getProjectTriggers().filter((t) => t.getHandlerFunction() === 'importHistory').forEach((t) => ScriptApp.deleteTrigger(t));
  if (wait) ScriptApp.newTrigger('importHistory').timeBased().after(wait).create();
}

/** What each kind of file is copied as. The same as in exportText_. */
const VERSION_TYPES = {
  'application/vnd.google-apps.document': 'text/markdown',
  'application/vnd.google-apps.presentation': 'text/plain',
  'application/vnd.google-apps.spreadsheet': 'text/csv',
};

/** The versions Google kept of a file, oldest first. */
function readVersions_(id) {
  const versions = [];
  let pageToken = '';
  do {
    const page = google_('https://www.googleapis.com/drive/v3/files/' + id + '/revisions?pageSize=1000&fields=' + encodeURIComponent('nextPageToken,revisions(id,modifiedTime,exportLinks,lastModifyingUser(displayName))')
      + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
    versions.push(...(page.revisions || []));
    pageToken = page.nextPageToken;
  } while (pageToken);
  return versions;
}

// --- Reading Drive -----------------------------------------------------------------------------

/** Everything that happened in the folder and all its subfolders. */
function readActivity_(since, until) {
  const events = [];
  let pageToken;
  do {
    const page = google_('https://driveactivity.googleapis.com/v2/activity:query', {
      ancestorName: 'items/' + folderId_(),
      filter: 'time >= "' + since + '" AND time < "' + until + '"',
      pageSize: 100,
      pageToken,
    });
    for (const a of page.activities || []) {
      const action = Object.keys(a.primaryActionDetail || {})[0];
      if (!action) continue;
      const d = a.primaryActionDetail[action];
      const user = ((a.actors || [])[0] || {}).user;
      const known = user && user.knownUser;
      for (const t of a.targets || []) {
        const item = t.driveItem || (t.fileComment && t.fileComment.parent);
        if (!item) continue;
        events.push({
          action,
          fileId: (item.name || '').replace('items/', '') || undefined,
          title: item.title,
          mimeType: item.mimeType,
          actorId: known ? (known.isCurrentUser ? 'me' : known.personName) : undefined,
          detail: detail_(action, d),
          at: a.timestamp || a.timeRange.endTime,
        });
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return events;
}

function detail_(action, d) {
  const titles = (list) => (list || []).map((p) => (p.driveItem || {}).title).filter(Boolean).join(', ');
  if (action === 'rename') return 'was "' + d.oldTitle + '"';
  if (action === 'move') {
    const from = titles(d.removedParents);
    const to = titles(d.addedParents);
    return [from && 'from ' + from, to && 'to ' + to].filter(Boolean).join(' ') || undefined;
  }
  if (action === 'comment') {
    const kind = Object.keys(d).find((k) => d[k] && d[k].subtype);
    return kind ? kind + ' ' + d[kind].subtype.toLowerCase() : undefined;
  }
  return undefined;
}

/** All files under a folder, one level of folders at a time. */
function listFolder_(rootId) {
  const files = [];
  const seen = new Set([rootId]);
  let level = [{ id: rootId, path: '' }];
  while (level.length) {
    const next = [];
    for (let i = 0; i < level.length; i += 30) {
      const paths = {};
      level.slice(i, i + 30).forEach((f) => (paths[f.id] = f.path));
      const q = '(' + Object.keys(paths).map((id) => "'" + id + "' in parents").join(' or ') + ') and trashed = false';
      let pageToken = '';
      do {
        const page = google_('https://www.googleapis.com/drive/v3/files?pageSize=1000&supportsAllDrives=true&includeItemsFromAllDrives=true'
          + '&fields=' + encodeURIComponent('nextPageToken,files(parents,' + FILE_FIELDS + ')')
          + '&q=' + encodeURIComponent(q) + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
        for (const f of page.files || []) {
          if (seen.has(f.id)) continue;
          seen.add(f.id);
          const path = paths[(f.parents || []).find((p) => p in paths)] || '';
          if (f.mimeType === FOLDER_TYPE) next.push({ id: f.id, path: path ? path + '/' + f.name : f.name });
          else files.push(fileRow_(f, path));
        }
        pageToken = page.nextPageToken;
      } while (pageToken);
    }
    level = next;
  }
  return files;
}

function readFile_(id) {
  const f = google_('https://www.googleapis.com/drive/v3/files/' + id + '?supportsAllDrives=true&fields=' + encodeURIComponent(FILE_FIELDS), null, true);
  return f && f.mimeType !== FOLDER_TYPE ? fileRow_(f) : null;
}

function fileRow_(f, path) {
  return {
    id: f.id, name: f.name, mimeType: f.mimeType, path, url: f.webViewLink,
    owner: ((f.owners || [])[0] || {}).displayName, lastModifiedBy: (f.lastModifyingUser || {}).displayName,
    createdTime: f.createdTime, modifiedTime: f.modifiedTime,
  };
}

/** Comments and replies written since a time. Quoted text that touches a private section is left out. */
function readComments_(fileId, since) {
  const out = [];
  let pageToken = '';
  let visible; // The doc's text without private sections, read only if a comment quotes something.
  do {
    const page = google_('https://www.googleapis.com/drive/v3/files/' + fileId + '/comments?pageSize=100&startModifiedTime=' + encodeURIComponent(since)
      + '&fields=' + encodeURIComponent('nextPageToken,comments(id,content,createdTime,assigneeEmailAddress,author(displayName),quotedFileContent(value),replies(id,content,action,createdTime,deleted,assigneeEmailAddress,author(displayName)))')
      + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''), null, true);
    if (!page) return out;
    for (const c of page.comments || []) {
      let quote = ((c.quotedFileContent || {}).value || '').replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
      if (quote) {
        if (visible === undefined) {
          const file = readFile_(fileId);
          visible = file ? letters_(exportText_(file.id, file.mimeType) || '') : '';
        }
        if (!visible.includes(letters_(quote))) quote = '';
      }
      const about = quote ? ' on "' + quote.slice(0, 300) + '"' : '';
      const assigned = (x) => (x.assigneeEmailAddress ? ' (assigned to ' + x.assigneeEmailAddress + ')' : '');
      const add = (id, author, text, at) => {
        if (at >= since && !isPrivate_(text)) out.push({ id, fileId, author: (author || {}).displayName, text: text.slice(0, 3000), at });
      };
      add(c.id, c.author, 'Comment' + about + assigned(c) + ': ' + (c.content || ''), c.createdTime);
      for (const r of c.replies || []) {
        if (r.deleted) continue;
        const verb = r.action === 'resolve' ? 'Resolved the comment' : r.action === 'reopen' ? 'Reopened the comment' : 'Reply to the comment';
        add(c.id + '/' + r.id, r.author, verb + ' "' + (isPrivate_(c.content || '') ? '' : (c.content || '').slice(0, 200)) + '"' + about + assigned(r) + (r.content ? ': ' + r.content : ''), r.createdTime);
      }
    }
    pageToken = page.nextPageToken;
  } while (pageToken);
  return out;
}

const letters_ = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '');

/** Copies one file's text to the app, without private sections. */
function sendText_(file) {
  const meta = readFile_(file.id);
  if (!meta) return; // Deleted since; the next full listing marks it removed.
  const base = { type: 'text', fileId: file.id, modifiedTime: meta.modifiedTime };
  let text;
  try {
    text = exportText_(file.id, meta.mimeType);
  } catch (e) {
    if (e.retryable) throw e;
    app_({ ...base, error: String(e.message).slice(0, 300) });
    return;
  }
  app_({ ...base, text: text.slice(0, MAX_TEXT) });
}

function exportText_(id, mimeType) {
  const as = {
    'application/vnd.google-apps.document': 'text/markdown',
    'application/vnd.google-apps.presentation': 'text/plain',
    'application/vnd.google-apps.spreadsheet': 'text/csv', // First sheet only.
  }[mimeType];
  if (!as && !/^text\/(plain|markdown|csv)$/.test(mimeType)) return '';
  const url = 'https://www.googleapis.com/drive/v3/files/' + id + (as ? '/export?mimeType=' + encodeURIComponent(as) : '?alt=media&supportsAllDrives=true');
  return removePrivate_(fetch_(url).getContentText('UTF-8'), mimeType === 'application/vnd.google-apps.presentation');
}

// --- Private sections --------------------------------------------------------------------------
// Keep the patterns and rules the same as in apps/web/lib/drive/text.ts.

const PRIVATE_HEADING =
  /\b(access|log-?ins?|sign-?ins?|credentials?|passwords?|accounts?|billing|payments?|bank(ing)?|secrets?|api keys?|2fa|recovery|supabase|vercel|repository|social media|instagram|linkedin)\b/i;
const PRIVATE_WORDS = /\b(passwords?|passwd|pwd|passcode|cvv|api[ _-]?key|secret key|recovery code|routing number|account number)\b|\b(pass|pw|pin|username|user|login)\s*[:=]/i;
const CARD_NUMBER = /\b(?:\d[ -]?){13,19}\b/;
const PRIVATE_KEYS = /\b(sk|rk|pk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bsb_secret_\w+|\beyJ[\w-]{20,}|\bAIza[\w-]{30,}/;

function isPrivate_(text) {
  // Links are skipped when looking for card numbers, since doc links contain long ids.
  return PRIVATE_WORDS.test(text) || PRIVATE_KEYS.test(text) || CARD_NUMBER.test(text.replace(/https?:\/\/[^\s)]+/g, ''));
}

/** Drops every section with a private heading (and all under it), and every section that mentions a password or key. */
function removePrivate_(markdown, slides) {
  markdown = markdown.replace(/\r/g, '').replace(/^\[image\d+\]:.*$/gm, '');
  if (slides) return markdown.split(/\n\s*\n/).filter((p) => !isPrivate_(p)).join('\n\n');
  const lines = markdown.split('\n');
  let stack = [];
  let current = { path: [], lines: [] };
  const sections = [current];
  lines.forEach((line, i) => {
    const h = headingAt_(line, lines[i + 1]);
    if (h) {
      stack = stack.filter((s) => s.level < h.level).concat(h);
      current = { path: stack.map((s) => s.title), lines: [] };
      sections.push(current);
    }
    current.lines.push(line);
  });
  return sections
    .filter((s) => !s.path.some((p) => PRIVATE_HEADING.test(p)) && !isPrivate_(s.path.concat(s.lines).join('\n')))
    .map((s) => s.lines.join('\n'))
    .join('\n');
}

function headingAt_(line, next) {
  const plain = (s) => s.replace(/\\([^\w\s])/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/[*_~`#]+/g, '').trim();
  const t = line.trim();
  const h = /^(#{1,6})\s+(.+)$/.exec(t);
  let found = null;
  if (h) found = { level: h[1].length, title: plain(h[2]) };
  else if (/^\*\*[^*]+\*\*\s*:?$/.test(t) && t.length < 90) {
    const title = plain(t).replace(/:$/, '');
    found = { level: /^(mon|tues|wednes|thurs|fri|satur|sun)day$/i.test(title) ? 8 : 7, title };
  } else if (t.startsWith('|') && /^\|[\s:|-]+\|$/.test((next || '').trim())) {
    const filled = t.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim()).filter(Boolean);
    if (filled.length === 1) found = { level: 7, title: plain(filled[0]) };
  }
  return found && found.title ? found : null;
}

// --- Requests ----------------------------------------------------------------------------------

function property_(name) {
  return (PropertiesService.getScriptProperties().getProperty(name) || '').trim();
}

function folderId_() {
  const value = property_('FOLDER');
  const id = (/folders\/([\w-]+)/.exec(value) || /^([\w-]{10,})$/.exec(value) || [])[1];
  if (!id) throw new Error('Set the FOLDER script property to the Thinking Machines folder link.');
  return id;
}

/** Calls the operations app. */
function app_(body) {
  const secret = property_('SECRET');
  if (!secret) throw new Error('Set the SECRET script property (same value as DRIVE_SYNC_SECRET in the app).');
  const res = UrlFetchApp.fetch(property_('APP_URL') || DEFAULT_APP_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + secret },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
    followRedirects: false, // Never carry the secret to another address.
  });
  if (res.getResponseCode() !== 200) throw new Error('The app answered ' + res.getResponseCode() + ': ' + reason_(res).slice(0, 200));
  return JSON.parse(res.getContentText());
}

/** Calls a Google API as the account that owns this script. With `optional`, a missing file returns null. */
function google_(url, body, optional) {
  const res = fetch_(url, body, optional);
  return res && JSON.parse(res.getContentText());
}

/** Retries for up to about a minute and a half when Google is busy or asks to slow down, but never waits past RUN_ENDS. */
function fetch_(url, body, optional) {
  for (let attempt = 0; ; attempt++) {
    const res = UrlFetchApp.fetch(url, {
      method: body ? 'post' : 'get',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      muteHttpExceptions: true,
      ...(body ? { contentType: 'application/json', payload: JSON.stringify(body) } : {}),
    });
    const code = res.getResponseCode();
    if (code === 200) return res;
    if (optional && code === 404) return null;
    const retryable = code === 429 || code >= 500 || (code === 403 && /rate_?limit/i.test(res.getContentText()));
    const waitMs = retryable ? retryAfter_(res) : 0;
    const pause = Math.max(1000 * Math.pow(2, attempt) * (1 + Math.random() / 2), waitMs);
    if (retryable && attempt < 6 && Date.now() + pause < RUN_ENDS) {
      Utilities.sleep(pause);
      continue;
    }
    throw Object.assign(new Error('Google answered ' + code + ': ' + reason_(res)), { retryable, waitMs });
  }
}

/** How long the answer asks us to wait, in ms: its Retry-After header is seconds or a date. At most a day. */
function retryAfter_(res) {
  const headers = res.getHeaders(), name = Object.keys(headers).find((k) => k.toLowerCase() === 'retry-after');
  const value = name ? String(headers[name]) : '';
  const ms = /^\d+$/.test(value) ? value * 1000 : Date.parse(value) - Date.now();
  return Math.min(Math.max(ms || 0, 0), 24 * 60 * 60 * 1000);
}

/** Why a request failed, short enough for the log. Web pages are left out. */
function reason_(res) {
  const code = res.getResponseCode(), text = res.getContentText().trim();
  if (code === 429) return 'too many requests';
  if (text && !text.startsWith('<')) return text.slice(0, 300);
  return { 401: 'not signed in', 403: 'not allowed', 404: 'not found' }[code] || (code >= 500 ? 'a temporary problem' : 'no reason given');
}
