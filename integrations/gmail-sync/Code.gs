/**
 * Copies the club's email to the operations app, and sends or drafts the replies officers approve there.
 *
 * Google has no permission for "drafts but no sending", so this script could send any email. It only does so in
 * sendReply_, for a reply an officer clicked on in the app, and at most once.
 *
 * Setup steps are in README.md next to this file. Script Properties it needs:
 *   SECRET          same value as GMAIL_SYNC_SECRET in the app
 *   CLUB_ADDRESSES  other addresses that reach this inbox, like an alias, separated by commas
 *   IMPORT_FROM, IMPORT_TO  only for importMail: first and last day, like 2026-08-17
 *   APP_URL         optional; defaults to the production app
 * It keeps its own notes there too: ACCOUNT, IMPORT, USED and REPLY_...
 */
const DEFAULT_APP_URL = 'https://operations-five-steel.vercel.app/ops/api/gmail';
const GMAIL = 'https://gmail.googleapis.com/gmail/v1/users/me';
/** Stop starting new work after this long. Google ends a run at 6 minutes. */
const TIME_BUDGET_MS = 4 * 60 * 1000;
/** Google allows 90 minutes of timer runs a day, shared with the Drive script. Past this, check every 5 minutes. */
const SLOW_AFTER_S = 45 * 60;
/** Emails sent to the app in one request. */
const BATCH = 20;
const MAX_TEXT = 8000;
const SKIP_LABELS = ['SPAM', 'TRASH', 'DRAFT', 'CHAT', 'CATEGORY_PROMOTIONS', 'CATEGORY_SOCIAL'];

/** Run this once by hand. Checks the settings, does the first check, and turns on the 1-minute timer. */
function setup() {
  sendAccount_();
  checkMail();
  stop();
  ScriptApp.newTrigger('checkMail').timeBased().everyMinutes(1).create();
  console.log('Done. Watching ' + account_().address + ' every minute.');
}

/** Run this to stop watching. Approved replies stop going out too. */
function stop() {
  ScriptApp.getProjectTriggers().forEach((t) => ScriptApp.deleteTrigger(t));
}

/** Runs every minute. The app remembers where the last check ended, so a missed run is caught up by the next one. */
function checkMail(event) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return; // The previous run is still going.
  const started = Date.now();
  const used = usedToday_();
  try {
    if (event && used.seconds > SLOW_AFTER_S && started - used.last < 4.5 * 60 * 1000) return;
    reportReplies_();
    let state = app_({ type: 'check' });
    if (!state.historyId || state.needAccount) state = { ...state, ...sendAccount_() };
    // One bad reply must not hold up the mail.
    state.replies.forEach((id) => {
      try {
        sendReply_(id);
      } catch (e) {
        console.error('Reply ' + id + ': ' + e.message);
      }
    });
    readNew_(state, started);
    importSlice_(started);
  } finally {
    if (event) set_('USED', { ...used, seconds: used.seconds + Math.ceil((Date.now() - started) / 1000), last: started });
    lock.releaseLock();
  }
}

/** Timer seconds used today. Runs started by hand don't count. */
function usedToday_() {
  const day = Utilities.formatDate(new Date(), 'America/New_York', 'yyyy-MM-dd');
  const used = get_('USED');
  return used && used.day === day ? used : { day, seconds: 0, last: 0 };
}

/** Tells the app which addresses are the club's, and where reading starts the first time. */
function sendAccount_(reset) {
  const profile = google_(GMAIL + '/profile');
  const sendAs = google_(GMAIL + '/settings/sendAs').sendAs || [];
  const main = sendAs.find((s) => s.isDefault) || { sendAsEmail: profile.emailAddress };
  const addresses = [profile.emailAddress, ...sendAs.map((s) => s.sendAsEmail), ...property_('CLUB_ADDRESSES').split(',')]
    .map((a) => a.trim().toLowerCase())
    .filter(Boolean);
  set_('ACCOUNT', { address: profile.emailAddress });
  return app_({
    type: 'account', addresses: [...new Set(addresses)], from: main.sendAsEmail, fromName: main.displayName || '',
    historyId: String(profile.historyId), reset: Boolean(reset),
  });
}

const account_ = () => get_('ACCOUNT') || { address: '' };

// --- New mail ----------------------------------------------------------------------------------

/** Sends everything that arrived or was sent since the last check. With nothing new, this is one small request. */
function readNew_(state, started) {
  let pageToken = '';
  do {
    let page;
    try {
      page = google_(GMAIL + '/history?maxResults=500&historyTypes=messageAdded&historyTypes=labelRemoved&startHistoryId=' + state.historyId
        + (pageToken ? '&pageToken=' + encodeURIComponent(pageToken) : ''));
    } catch (e) {
      if (e.code !== 404) throw e;
      // Google forgot that far back (usually after a week). List the mail since then by date instead.
      const from = (Date.parse(state.savedAt) || Date.now() - 7 * 86400 * 1000) - 3600 * 1000;
      const others = (get_('IMPORT') || []).filter((j) => !(j.late && j.from === from));
      set_('IMPORT', [...others, { from, to: Date.now() + 60000, pageToken: '', count: 0, late: true }]);
      sendAccount_(true);
      return;
    }
    // Take whole records, so the place we stopped at is always between two of them.
    let ids = [];
    let late = [];
    const records = page.history || [];
    for (let i = 0; i < records.length; i++) {
      const r = records[i];
      ids.push(...(r.messagesAdded || []).map((m) => m.message.id));
      // Someone took it out of spam or promotions: it's news now, whenever it was sent.
      late.push(...(r.labelsRemoved || []).filter((m) => m.labelIds.some((l) => SKIP_LABELS.includes(l))).map((m) => m.message.id));
      if (ids.length + late.length < BATCH && i < records.length - 1) continue;
      if (ids.length + late.length) app_({ type: 'messages', messages: readMessages_(ids, late), historyId: String(r.id) });
      ids = [];
      late = [];
      if (Date.now() - started > TIME_BUDGET_MS) return; // The next check goes on from here.
    }
    pageToken = page.nextPageToken;
    // Moving the starting point costs a request, so with no mail it's done only now and then.
    if (!pageToken && (records.length || state.stale)) app_({ type: 'messages', messages: [], historyId: String(page.historyId) });
  } while (pageToken);
}

/** Reads messages by id, leaving out the ones that shouldn't be copied. */
function readMessages_(ids, late) {
  const all = [...new Set([...ids, ...late])];
  const out = [];
  for (let i = 0; i < all.length; i += BATCH) {
    const part = all.slice(i, i + BATCH);
    const url = (id) => GMAIL + '/messages/' + id + '?format=full';
    const answers = UrlFetchApp.fetchAll(part.map((id) => ({ url: url(id), headers: auth_(), muteHttpExceptions: true })));
    answers.forEach((res, n) => {
      // 404: deleted since. Anything else that went wrong is tried again, and stops the check if it keeps failing.
      const code = res.getResponseCode();
      const m = code === 200 ? JSON.parse(res.getContentText()) : code === 404 ? null : google_(url(part[n]), true);
      const row = m && row_(m);
      if (row) out.push({ ...row, late: late.includes(m.id) && !ids.includes(m.id) });
    });
  }
  return out;
}

/** What the app gets about one email, or null to skip it. */
function row_(m) {
  const labels = m.labelIds || [];
  if (labels.some((l) => SKIP_LABELS.includes(l))) return null;
  const base = {
    id: m.id, threadId: m.threadId, at: new Date(Number(m.internalDate)).toISOString(),
    url: 'https://mail.google.com/mail/u/?authuser=' + encodeURIComponent(account_().address) + '#all/' + m.threadId,
  };
  try {
    const headers = m.payload.headers || [];
    const all = (name) => headers.filter((h) => h.name.toLowerCase() === name).map((h) => decodeWords_(h.value)).join(', ').replace(/\s+/g, ' ');
    const from = all('from');
    const subject = all('subject');
    const body = { plain: '', html: '', attachments: [] };
    readPart_(m.payload, body);
    const html = htmlText_(body.html);
    const text = body.plain.trim() ? body.plain : html;
    // Look at everything, including quoted text that won't be sent.
    if (isAccountMail_(from + ' ' + all('reply-to'), subject, [body.plain, html, m.snippet || ''].join('\n'))) {
      console.log('Skipped as sign-in mail: ' + from + ', ' + base.at); // No subject: it can hold the code.
      return null;
    }
    return {
      ...base, from, to: all('to'), cc: all('cc'), replyTo: all('reply-to'), subject,
      text: cut_(removeSecrets_(newText_(text, subject))), attachments: body.attachments.slice(0, 20),
      // Gmail marks what this account sent. Mail that came in over the internet has delivery headers, whatever its From says.
      fromClub: labels.includes('SENT') && !headers.some((h) => /^(delivered-to|return-path|received-spf|authentication-results|arc-.*)$/i.test(h.name)),
    };
  } catch (e) {
    // One odd email must not block the rest.
    console.error('Could not read message ' + m.id + ': ' + e.message);
    return { ...base, from: '', to: '', cc: '', replyTo: '', subject: '(could not be read)', text: '[The script could not read this email. Open it in Gmail.]', attachments: [], fromClub: false };
  }
}

const cut_ = (s) => (s.length > MAX_TEXT ? s.slice(0, MAX_TEXT) + '\n[The rest is in Gmail.]' : s);

/** Collects the text and attachment names. Attached emails count as attachments. */
function readPart_(part, out) {
  const type = (part.mimeType || '').toLowerCase();
  const header = (name) => ((part.headers || []).find((h) => h.name.toLowerCase() === name) || {}).value || '';
  if (part.filename || type === 'message/rfc822') {
    const logo = type.startsWith('image/') && header('content-id') && !/^attachment/i.test(header('content-disposition'));
    if (!logo) out.attachments.push(decodeWords_(part.filename || 'attached email').slice(0, 200));
    return;
  }
  if (type === 'text/plain' || type === 'text/html') {
    const data = part.body && part.body.data;
    if (data) out[type === 'text/plain' ? 'plain' : 'html'] += decode_(Utilities.base64DecodeWebSafe(data), (/charset="?([\w-]+)/i.exec(header('content-type')) || [])[1]) + '\n';
  }
  (part.parts || []).forEach((p) => readPart_(p, out));
}

/** UTF-8 if it reads as UTF-8, whatever the email says; otherwise the charset it names. */
function decode_(bytes, charset) {
  const blob = Utilities.newBlob(bytes);
  const text = blob.getDataAsString('UTF-8');
  if (!text.includes('\ufffd') || !charset) return text;
  try {
    return blob.getDataAsString(charset);
  } catch (e) {
    return text;
  }
}

/** Headers with accents or emoji can arrive as =?UTF-8?B?...?= */
function decodeWords_(s) {
  return String(s || '').replace(/(=\?[^?]+\?[bq]\?[^?]*\?=)\s+(?==\?)/gi, '$1').replace(/=\?([^?*]+)[^?]*\?([bq])\?([^?]*)\?=/gi, (whole, charset, kind, data) => {
    try {
      const bytes = kind.toLowerCase() === 'b'
        ? Utilities.base64Decode(data)
        : [].concat(...data.replace(/_/g, ' ').split(/(=[0-9a-f]{2})/i).map((p) =>
          /^=[0-9a-f]{2}$/i.test(p) ? [(parseInt(p.slice(1), 16) << 24) >> 24] : Array.from(p, (c) => c.charCodeAt(0))));
      return decode_(bytes, charset);
    } catch (e) {
      return whole;
    }
  });
}

/** Plain text of an HTML email. Quoted parts get "> " in front, like in a plain-text email. */
function htmlText_(html) {
  if (!html) return '';
  const entity = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", rsquo: '’', lsquo: '‘', ldquo: '“', rdquo: '”', ndash: '–', mdash: '—', hellip: '…', bull: '•', zwnj: '', zwj: '', shy: '' };
  const number = (n) => (n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : '');
  const decoded = (s) => s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (all, hex, dec, name) =>
    hex ? number(parseInt(hex, 16)) : dec ? number(Number(dec)) : name.toLowerCase() in entity ? entity[name.toLowerCase()] : all);
  let depth = 0;
  let out = '';
  const visible = html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(style|script|head|title)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/\s+/g, ' ');
  for (const piece of visible.split(/(<[^>]*>)/)) {
    const tag = /^<(\/?)(\w+)/.exec(piece);
    if (!tag) {
      if (!piece.startsWith('<')) out += decoded(piece);
      continue;
    }
    const name = tag[2].toLowerCase();
    if (name === 'blockquote') depth = Math.max(0, depth + (tag[1] ? -1 : 1));
    if (/^(br|p|div|tr|li|ul|ol|table|h[1-6]|blockquote|hr)$/.test(name)) out += '\n' + '> '.repeat(depth) + (name === 'li' && !tag[1] ? '- ' : '');
    if (/^t[dh]$/.test(name) && tag[1]) out += ' ';
  }
  return out;
}

/** Only what this email adds: no quoted history, no signature. Anything unclear is kept. */
function newText_(text, subject) {
  let lines = text.replace(/\r/g, '').split('\n').map((l) => l.replace(/[ \t\u00a0]+$/, ''));
  const forwarded = /^\s*(fwd?|fw)\s*:/i.test(subject) || lines.some((l) => /^-{5,}\s*Forwarded message/i.test(l));
  if (!forwarded) {
    const next = (i) => lines.slice(i).find((l) => l.replace(/[>\s]/g, ''));
    for (let i = 0; i < lines.length; i++) {
      // Outlook puts the old email below a header block.
      const block = lines.slice(i + 1, i + 6).join('\n');
      if (/^-{3,}\s*Original Message\s*-{3,}/i.test(lines[i]) || (/^\*?From:\*?\s*\S/.test(lines[i]) && /^\*?(Sent|Date):/m.test(block) && /^\*?(To|Subject):/m.test(block))) {
        lines = lines.slice(0, i);
        break;
      }
      // "On Tue, Dec 1, 2026 at 3:05 PM Jane Doe <jane@example.com> wrote:", sometimes over three lines.
      for (let n = 1; n <= 3; n++) {
        const intro = lines.slice(i, i + n).join(' ').trim();
        if (!/^On\b.{8,400}\bwrote:$/.test(intro)) continue;
        if (/^\s*>/.test(next(i + n) || '>')) lines = [...lines.slice(0, i), ...lines.slice(i + n).filter((l) => !/^\s*>/.test(l))];
        else if (/\d/.test(intro) && /@/.test(intro)) lines = lines.slice(0, i);
        break;
      }
    }
  }
  const signature = lines.findIndex((l, i) => /^--\s*$/.test(l) && i >= lines.length - 15);
  if (signature >= 0 && !forwarded) lines = lines.slice(0, signature);
  return lines
    .filter((l) => !/^\s*(Sent from my \w+|Get Outlook for \w+.*|_{20,})\s*$/i.test(l))
    .join('\n')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

// --- Older mail --------------------------------------------------------------------------------

/** Copies mail from IMPORT_FROM through IMPORT_TO. Run it once: the timer finishes what doesn't fit in this run. */
function importMail() {
  const day = (name) => {
    const value = property_(name);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw new Error('Set the ' + name + ' script property to a date like 2026-08-17.');
    return value;
  };
  const midnight = (d) => Utilities.parseDate(d, 'America/New_York', 'yyyy-MM-dd').getTime();
  const from = midnight(day('IMPORT_FROM'));
  const to = midnight(Utilities.formatDate(new Date(midnight(day('IMPORT_TO')) + 36 * 3600 * 1000), 'America/New_York', 'yyyy-MM-dd'));
  if (to <= from) throw new Error('IMPORT_TO must not be before IMPORT_FROM.');
  const lock = LockService.getScriptLock();
  lock.waitLock(5 * 60 * 1000);
  try {
    if (!get_('ACCOUNT')) throw new Error('Run setup first.');
    const jobs = get_('IMPORT') || [];
    if (!jobs.some((j) => j.from === from && j.to === to)) set_('IMPORT', [...jobs, { from, to, pageToken: '', count: 0 }]);
    importSlice_(Date.now());
  } finally {
    lock.releaseLock();
  }
}

/** Goes on with an import for as long as this run has time. Each finished page is noted, and repeats are harmless. */
function importSlice_(started) {
  let jobs = get_('IMPORT') || [];
  while (jobs.length && Date.now() - started < TIME_BUDGET_MS) {
    const job = jobs[0];
    const q = 'after:' + Math.floor(job.from / 1000) + ' before:' + Math.floor(job.to / 1000);
    let page;
    try {
      page = google_(GMAIL + '/messages?maxResults=' + BATCH + '&q=' + encodeURIComponent(q) + (job.pageToken ? '&pageToken=' + encodeURIComponent(job.pageToken) : ''));
    } catch (e) {
      if (e.code !== 400 || !job.pageToken) throw e;
      job.pageToken = ''; // The bookmark expired. Start the range over; the app ignores what it has.
      set_('IMPORT', jobs);
      continue;
    }
    const ids = (page.messages || []).map((m) => m.id);
    const messages = job.late ? readMessages_([], ids) : readMessages_(ids, []);
    if (messages.length) app_({ type: 'messages', messages });
    job.count += messages.length;
    job.pageToken = page.nextPageToken || '';
    if (!job.pageToken) {
      console.log('Import finished: ' + job.count + ' emails copied.');
      jobs = jobs.slice(1);
    }
    set_('IMPORT', jobs);
  }
  if (jobs.length) console.log('Import: ' + jobs[0].count + ' emails so far. The timer goes on with it.');
}

// --- Replies -----------------------------------------------------------------------------------

/**
 * Sends or drafts one approved reply. The app hands each approval out once. What happened is noted before and after the
 * request to Gmail, so if this run dies the next one reports it instead of trying again.
 */
function sendReply_(id) {
  const key = 'REPLY_' + id;
  set_(key, { outcome: 'failed', error: 'The script stopped before it reached Gmail.' });
  const { reply } = app_({ type: 'claim', id });
  if (!reply) return remove_(key); // Taken back, or already handled.
  let result;
  try {
    const raw = buildReply_(reply);
    set_(key, { outcome: 'unknown', error: 'The script stopped while talking to Gmail.' });
    result = deliver_(reply, raw);
  } catch (e) {
    // Only building can throw: deliver_ never does.
    result = { outcome: get_(key).outcome, error: String(e.message).slice(0, 300) };
  }
  set_(key, result);
  reportReplies_();
}

/** One request, never repeated. Only a clear refusal from Gmail counts as "didn't happen". */
function deliver_(reply, raw) {
  const message = { raw, threadId: reply.threadId };
  let res;
  try {
    res = UrlFetchApp.fetch(GMAIL + (reply.mode === 'send' ? '/messages/send' : '/drafts'), {
      method: 'post', contentType: 'application/json', headers: auth_(), muteHttpExceptions: true, followRedirects: false,
      payload: JSON.stringify(reply.mode === 'send' ? message : { message }),
    });
  } catch (e) {
    return { outcome: 'unknown', error: 'No answer from Gmail: ' + String(e.message).slice(0, 200) };
  }
  const code = res.getResponseCode();
  if (code >= 200 && code < 300) return { outcome: 'done' };
  const error = 'Gmail answered ' + code + ': ' + res.getContentText().slice(0, 200);
  return { outcome: code >= 400 && code < 500 && code !== 408 ? 'failed' : 'unknown', error };
}

/** Tells the app how each reply went. The note is kept until the app has it. */
function reportReplies_() {
  const saved = PropertiesService.getScriptProperties().getProperties();
  Object.keys(saved).filter((k) => k.startsWith('REPLY_')).forEach((key) => {
    app_({ type: 'result', id: key.slice(6), ...JSON.parse(saved[key]) });
    remove_(key);
  });
}

/** The email itself: exactly the recipients and text the officer saw, as an answer in the thread. */
function buildReply_(reply) {
  const original = google_(GMAIL + '/messages/' + reply.messageId + '?format=metadata&metadataHeaders=Message-ID&metadataHeaders=References');
  if (original.threadId !== reply.threadId) throw new Error('The email is no longer in that thread.');
  const header = (name) => ((((original.payload || {}).headers || []).find((h) => h.name.toLowerCase() === name) || {}).value || '').replace(/\s+/g, ' ').trim();
  const people = (list) => {
    list.forEach((a) => {
      if (!/^[\x21-\x7e]+$/.test(a) || !/^[^\s<>()[\],;:\\"@]+@[^\s<>()[\],;:\\"@]+$/.test(a)) throw new Error('Not an email address: ' + a);
    });
    return list.join(',\r\n ');
  };
  if (!reply.to.length || !reply.text.trim()) throw new Error('The reply has no recipient or no text.');
  const id = header('message-id');
  const name = reply.fromName.replace(/["\\\r\n]/g, '');
  const lines = [
    reply.from && 'From: ' + (name ? (/^[\x20-\x7e]+$/.test(name) ? '"' + name + '"' : encodeWords_(name)) + ' ' : '') + '<' + people([reply.from]) + '>',
    'To: ' + people(reply.to),
    reply.cc.length && 'Cc: ' + people(reply.cc),
    'Subject: ' + encodeWords_(reply.subject),
    id && 'In-Reply-To: ' + id,
    id && 'References: ' + (header('references') + ' ' + id).trim().split(' ').join('\r\n '),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Utilities.base64Encode(reply.text.replace(/\r?\n/g, '\r\n'), Utilities.Charset.UTF_8).replace(/(.{76})/g, '$1\r\n'),
  ].filter((l) => l || l === '');
  return Utilities.base64EncodeWebSafe(lines.join('\r\n'), Utilities.Charset.UTF_8);
}

/** Makes a header value safe: one line, and accents or emoji encoded in short pieces. */
function encodeWords_(value) {
  const s = value.replace(/\s+/g, ' ').trim();
  if (/^[\x20-\x7e]*$/.test(s) && !s.includes('=?')) return s;
  const chars = Array.from(s);
  const words = [];
  for (let i = 0; i < chars.length; i += 10) words.push('=?UTF-8?B?' + Utilities.base64Encode(chars.slice(i, i + 10).join(''), Utilities.Charset.UTF_8) + '?=');
  return words.join('\r\n ');
}

// --- What never leaves Google ------------------------------------------------------------------
// Keep everything between these two lines the same as in apps/web/lib/gmail/private.ts.

// --- same in both files: start ---
/** Mail about signing in or account security. Checked against the subject and all of the text, on one line. */
const ACCOUNT_MAIL = [
  /\b(verification|verify|security|sign[- ]?(in|on)|log[- ]?(in|on)|authentication|authenticator|authori[sz]ation|one[- ]?time|single[- ]use|recovery|backup|reset|2fa|mfa)[- ]?(pass)?(codes?|pins?|passwords?|links?|tokens?)\b/i,
  /\b(passwords?|passcodes?|passphrase)\b[^.]{0,40}\b(reset|chang\w+|expir\w+|updat\w+|recover\w*|forg[eo]t\w*|compromised|breach\w*)\b/i,
  /\b(reset|resetting|chang(e|ed|ing)|expir\w+|updat(e|ed|ing)|recover\w*|forg[eo]t\w*|set|create|choose|new|temporary)\b[^.]{0,30}\b(passwords?|passcodes?|passphrase)\b/i,
  /\bmagic[- ]?link\b|\bpasswordless\b|\bpasskeys?\b/i,
  /\b(two|2|multi)[- ]?(factor|step)\b|\b(2fa|mfa|otp|totp)\b/i,
  /\b(click|tap|use|follow|button|link|code)\b[^.]{0,60}\bto (securely )?(sign|log)[- ]?(in|on)\b(?!\s+(at|for)\s+(the|this|our|an?)\s+(door|desk|front|event|meeting|workshop|table))/i,
  /\b(sign|log)(ged|ing)?[- ]?(in|on)s?\b[^.]{0,30}\b(attempts?|requests?|alerts?|detected|blocked|from (a|an) (new|unknown|unrecogni[sz]ed)|to your account)\b/i,
  /\b(new|unusual|suspicious|unrecogni[sz]ed|unknown|blocked|recent)\b[^.]{0,20}\b(sign|log)[- ]?(in|on)s?\b(?!\s+(process|sheets?|forms?|systems?|tables?|desks?|procedures?))/i,
  /\b(unusual|suspicious|unrecogni[sz]ed|unknown|blocked)\b[^.]{0,20}\bdevices?\b|\bnew device\b[^.]{0,40}\b(sign|signed|log|logged|added|account)\b|\b(new|unusual|suspicious|recent)\b[^.]{0,20}\baccount activity\b/i,
  /\bsecurity (alerts?|notices?|notifications?|warnings?|keys?|activity|checkup)\b|\byour security info(rmation)?\b/i,
  /\b(verify|confirm|activate|validate|recover|unlock|secure)\s+(that\s+)?(this|your|the)\s+(\w+\s+){0,2}(e-?mail|account|identity|device|(sign|log)[- ]?in)\b/i,
  /\b(recovery (e-?mail|phone|codes?|keys?)|app passwords?|access to your [^.]{0,30}accounts?|your [^.]{0,30}account (was|has been|is) (locked|suspended|accessed|compromised|disabled))\b/i,
];
/** Could be a sign-in code, or the code for a room or a ticket. Skipped too, unless the email is about a booking or a call. */
const MAYBE_CODE = [
  /\b(access|confirmation|activation|temporary)[- ]?(pass)?(codes?|pins?|links?|tokens?)\b/i,
  /\b\d[\d -]{2,9}\d is your\b[^.]{0,40}\b(code|pin)\b|\byour\b[^.]{0,30}\bcode is\b/i,
  /\bcode\b[^.\d]{0,60}\b\d{3}[- ]?\d{3,5}\b/i,
  /(?<!zip |postal )\b(code|pin)\s*(is|:)\s*(\d[- ]?){4,8}\b/i,
  /(?<!zip |postal )\b(Code|code|CODE)\s*(is|:)\s*(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{3,11}\b/,
  /\b(code|enter|use|type)\b[^.]{0,60}\b(\d ){5,7}\d\b/i,
];
const BOOKING = /\b(book(ing|ings|ed)|reserv(ation|ations|ed)|rooms?|venue|tickets?|check-?in|door|building|locker|catering|deliver(y|ed))\b/i;
/** In those emails the code itself is hidden: digits after "code" or "pin", before "is your code", or alone on a line. */
const CODE_AFTER = /\b((?:codes?|pins?)\b[^\n\d]{0,40}?)(?<![A-Za-z])(\d(?:[ -]?\d){3,8})\b/gi;
const CODE_BEFORE = /\b\d(?:[ -]?\d){3,8}(?= is your\b)/gi;
const CODE_ALONE = /^\s*\d(?:[ -]?\d){3,7}\s*$/;

/** Senders that only write about signing in. */
const ACCOUNT_SENDER =
  /@accounts\.google\.com|accountprotection\.microsoft\.com|\b(account-?security|security|verify|verification|auth|authentication|login|sign-?in|passwords?|2fa|duo)(-?(no-?reply|alerts?|notifications?))?@/i;

/** Lines that hold a password, key or card number are taken out; the rest of the email is kept. */
const SECRET_LINE = /\b(passwords?|passwd|pwd|passcode|cvv|api[ _-]?key|secret key|recovery code|routing number|account number)\b|\b(pass|pw|pin|username|user|login)\s*[:=]/i;
const SECRET_KEY = /\b(sk|rk|pk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bsb_secret_\w+|\beyJ[\w-]{20,}|\bAIza[\w-]{30,}/;
const CARD_NUMBER = /\b(?:\d[ -]?){13,19}\b/;
const LINK = /https?:\/\/[^\s<>)\]"]+/gi;
/** Links that sign someone in, or carry a key. */
const SECRET_LINK = /token|secret(?!ar)|passw|pwd|passcode|magic|verif|reset|recover|activat|(?<![a-z])(sign|log)[-_]?in(?![a-z]|[-_]?(sheet|form))|oauth|[?&#](code|key|auth|sig|signature|otp|ticket)=/i;

/** Links to join a video call are kept, with the passcode near them. A host's own start link (zak) is not. */
const MEETING_LINK =
  /^https?:\/\/(?!\S*[?&]zak=)(([\w-]+\.)*zoom\.us\/(j|my|w|(meeting|webinar)\/register)\/|([\w-]+\.)*zoomgov\.com\/j\/|meet\.google\.com\/|teams\.(microsoft|live)\.com\/(l\/meetup-join|meet)\/|[\w-]+\.webex\.com\/(meet|join|[\w-]+\/j\.php))/i;
const MEETING_ID = /\bmeeting (id|number)\b/i;
const MEETING_PASSCODE = /^[\s>*]*((meeting|webinar|event) )?(passcode|(?<=(meeting|webinar|event) )password)\s*:[\s*]*\S{1,20}\s*$/i;
const NEAR = 8;
// --- same in both files: end ---

/** One line, without the invisible characters that could hide a word from the patterns. */
const flat_ = (s) => s.normalize('NFKC').replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, '').replace(/\s+/g, ' ');

/** Marks the 'Passcode: 1234' lines that belong to a video call. */
function meetingPasscodes_(lines) {
  const calls = lines.map((l) => MEETING_ID.test(l) || (l.match(LINK) || []).some((url) => MEETING_LINK.test(url)));
  return lines.map((l, i) => MEETING_PASSCODE.test(l) && calls.slice(Math.max(0, i - NEAR), i + NEAR + 1).includes(true));
}

/** Sign-in codes, password resets, security alerts and sign-in links. These are never kept at all. */
function isAccountMail_(from, subject, text) {
  const lines = text.split('\n');
  const passcodes = meetingPasscodes_(lines);
  const all = flat_(subject + ' . ' + lines.filter((_, i) => !passcodes[i]).join('\n'));
  if (ACCOUNT_SENDER.test(flat_(from)) || hasSecret_(subject) || ACCOUNT_MAIL.some((p) => p.test(all))) return true;
  return MAYBE_CODE.some((p) => p.test(all)) && !BOOKING.test(all) && !(text.match(LINK) || []).some((url) => MEETING_LINK.test(url));
}

function hasSecret_(line) {
  const s = flat_(line).replace(LINK, ' ');
  return SECRET_LINE.test(s) || SECRET_KEY.test(s) || CARD_NUMBER.test(s);
}

/** Takes out lines with a password, key or card number, links that sign someone in, and codes that could. */
function removeSecrets_(text) {
  const lines = text.split('\n');
  const passcodes = meetingPasscodes_(lines);
  const codes = MAYBE_CODE.some((p) => p.test(flat_(text)));
  let labelOnly = false; // "Password:" with the password on the next line.
  return lines
    .map((line, i) => {
      if (!line.trim() || passcodes[i]) return line;
      const secret = labelOnly || hasSecret_(line);
      labelOnly = hasSecret_(line) && /[:=]\s*$/.test(line);
      if (secret) return '[line removed: may hold a password or key]';
      if (codes && CODE_ALONE.test(line)) return '[code removed]';
      // Links are set aside first, so a number inside one isn't taken for a code.
      return line
        .split(/(https?:\/\/[^\s<>)\]"]+)/i)
        .map((part, n) => {
          if (n % 2) return !MEETING_LINK.test(part) && (SECRET_LINK.test(part) || SECRET_KEY.test(part)) ? '[link removed]' : part;
          return codes ? part.replace(CODE_AFTER, '$1[code removed]').replace(CODE_BEFORE, '[code removed]') : part;
        })
        .join('');
    })
    .join('\n');
}

// --- Requests ----------------------------------------------------------------------------------

function property_(name) {
  return (PropertiesService.getScriptProperties().getProperty(name) || '').trim();
}
const get_ = (name) => JSON.parse(property_(name) || 'null');
const set_ = (name, value) => PropertiesService.getScriptProperties().setProperty(name, JSON.stringify(value));
const remove_ = (name) => void PropertiesService.getScriptProperties().deleteProperty(name);
const auth_ = () => ({ Authorization: 'Bearer ' + ScriptApp.getOAuthToken() });

/** Calls the operations app. */
function app_(body) {
  const secret = property_('SECRET');
  if (!secret) throw new Error('Set the SECRET script property (same value as GMAIL_SYNC_SECRET in the app).');
  const res = UrlFetchApp.fetch(property_('APP_URL') || DEFAULT_APP_URL, {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + secret },
    payload: JSON.stringify(body),
    muteHttpExceptions: true,
    followRedirects: false, // Never carry the secret to another address.
  });
  if (res.getResponseCode() !== 200) throw new Error('The app answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 200));
  return JSON.parse(res.getContentText());
}

/** Reads from Gmail. Safe to repeat, so it waits out brief problems. With `optional`, a missing message returns null. */
function google_(url, optional) {
  for (let attempt = 0; ; attempt++) {
    const res = UrlFetchApp.fetch(url, { headers: auth_(), muteHttpExceptions: true });
    const code = res.getResponseCode();
    if (code === 200) return JSON.parse(res.getContentText());
    if (optional && code === 404) return null;
    const text = res.getContentText().slice(0, 300);
    if ((code === 429 || code >= 500 || (code === 403 && /rateLimit/i.test(text))) && attempt < 3) {
      Utilities.sleep(1000 * Math.pow(2, attempt));
      continue;
    }
    throw Object.assign(new Error('Google answered ' + code + ': ' + text), { code });
  }
}
