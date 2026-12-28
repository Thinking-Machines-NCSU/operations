// Takes logins out of calendar events. Email and Discord messages aren't filtered.

/** Could be a sign-in code, or the code for a room or a ticket. */
const MAYBE_CODE = [
  /\b(access|confirmation|activation|temporary)[- ]?(pass)?(codes?|pins?|links?|tokens?)\b/i,
  /\b\d[\d -]{2,9}\d is your\b[^.]{0,40}\b(code|pin)\b|\byour\b[^.]{0,30}\bcode is\b/i,
  /\bcode\b[^.\d]{0,60}\b\d{3}[- ]?\d{3,5}\b/i,
  /(?<!(zip|postal|promo|discount|coupon) )\b(code|pin)\s*(is|:)\s*(\d[- ]?){4,8}\b/i,
  /(?<!([Zz][Ii][Pp]|[Pp]ostal|[Pp]romo|[Dd]iscount|[Cc]oupon) )\b(Code|code|CODE)\s*(is|:)\s*(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{3,11}\b/,
  /\b(code|enter|use|type)\b[^.]{0,60}\b(\d ){5,7}\d\b/i,
];
/** The code itself is hidden: digits after "code" or "pin", before "is your code", or alone on a line. */
const CODE_AFTER = /(?<!(?:zip|postal|promo|discount|coupon) )\b((?:codes?|pins?)\b[^\n\d]{0,40}?)(?<![A-Za-z])(\d(?:[ -]?\d){3,8})\b/gi;
const CODE_BEFORE = /\b\d(?:[ -]?\d){3,8}(?= is your\b)/gi;
const CODE_ALONE = /^\s*\d(?:[ -]?\d){3,7}\s*$/;

/** Lines that hold a password, key or card number are taken out; the rest is kept. */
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

/** Leaves out the invisible padding and very long tracking links that automatic emails are full of. */
export function tidy(text: string) {
  return text
    .replace(/[\u00ad\u034f\u061c\u180e\u200b\u200c\u200e\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "")
    .replace(LINK, (url) => (url.length > 200 && !MEETING_LINK.test(url) ? "[long link]" : url))
    .replace(/[ \t\u00a0]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** One line, without the invisible characters that could hide a word from the patterns. */
const flat = (s: string) => s.normalize("NFKC").replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "").replace(/\s+/g, " ");

/** Marks the "Passcode: 1234" lines that belong to a video call. */
function meetingPasscodes(lines: string[]) {
  const calls = lines.map((l) => MEETING_ID.test(l) || (l.match(LINK) ?? []).some((url) => MEETING_LINK.test(url)));
  return lines.map((l, i) => MEETING_PASSCODE.test(l) && calls.slice(Math.max(0, i - NEAR), i + NEAR + 1).includes(true));
}

function hasSecret(line: string) {
  const s = flat(line).replace(LINK, " ");
  return SECRET_LINE.test(s) || SECRET_KEY.test(s) || CARD_NUMBER.test(s);
}

/** Takes out lines with a password, key or card number, links that sign someone in, and codes that could. */
export function removeSecrets(text: string) {
  const lines = text.split("\n");
  const passcodes = meetingPasscodes(lines);
  const codes = MAYBE_CODE.some((p) => p.test(flat(text)));
  let labelOnly = false; // "Password:" with the password on the next line.
  return lines
    .map((line, i) => {
      if (!line.trim() || passcodes[i]) return line;
      const secret = labelOnly || hasSecret(line);
      labelOnly = hasSecret(line) && /[:=]\s*$/.test(line);
      if (secret) return "[line removed: may hold a password or key]";
      if (codes && CODE_ALONE.test(line)) return "[code removed]";
      // Links are set aside first, so a number inside one isn't taken for a code.
      return line
        .split(/(https?:\/\/[^\s<>)\]"]+)/i)
        .map((part, n) => {
          if (n % 2) return !MEETING_LINK.test(part) && (SECRET_LINK.test(part) || SECRET_KEY.test(part)) ? "[link removed]" : part;
          return codes ? part.replace(CODE_AFTER, "$1[code removed]").replace(CODE_BEFORE, "[code removed]") : part;
        })
        .join("");
    })
    .join("\n");
}
