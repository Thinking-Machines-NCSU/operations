// What may not be copied out of the club's mailbox. The script filters before anything leaves Google; this second pass
// covers an out-of-date script. When unsure it skips: a missed email is still in Gmail.

// Keep everything between these two lines the same as in integrations/gmail-sync/Code.gs.
// --- same in both files: start ---
/** Mail about signing in or account security. Checked against the subject and all of the text, on one line. */
const ACCOUNT_MAIL = [
  /\b(verification|verify|security|sign[- ]?(in|on)|log[- ]?(in|on)|access|authentication|authenticator|authori[sz]ation|confirmation|activation|one[- ]?time|single[- ]use|temporary|recovery|backup|reset|2fa|mfa)[- ]?(pass)?(codes?|pins?|passwords?|links?|tokens?)\b/i,
  /\b(passwords?|passcodes?|passphrase)\b[^.]{0,40}\b(reset|chang\w+|expir\w+|updat\w+|recover\w*|forg[eo]t\w*|compromised|breach\w*)\b/i,
  /\b(reset|resetting|chang(e|ed|ing)|expir\w+|updat(e|ed|ing)|recover\w*|forg[eo]t\w*|set|create|choose|new|temporary)\b[^.]{0,30}\b(passwords?|passcodes?|passphrase)\b/i,
  /\bmagic[- ]?link\b|\bpasswordless\b|\bpasskeys?\b/i,
  /\b(two|2|multi)[- ]?(factor|step)\b|\b(2fa|mfa|otp|totp)\b/i,
  /\b(click|tap|use|follow|button|link|code)\b[^.]{0,60}\bto (securely )?(sign|log)[- ]?(in|on)\b/i,
  /\b(sign|log)(ged|ing)?[- ]?(in|on)s?\b[^.]{0,30}\b(attempts?|requests?|alerts?|detected|blocked|from (a|an) (new|unknown|unrecogni[sz]ed)|to your account)\b/i,
  /\b(new|unusual|suspicious|unrecogni[sz]ed|unknown|blocked|recent)\b[^.]{0,20}\b((sign|log)[- ]?(in|on)s?|devices?|account activity)\b/i,
  /\bsecurity (alerts?|notices?|notifications?|warnings?|info(rmation)?|keys?|activity|checkup)\b/i,
  /\b(verify|confirm|activate|validate|recover|unlock|secure)\s+(that\s+)?(this|your|the)\s+(\w+\s+){0,2}(e-?mail|account|identity|device|(sign|log)[- ]?in)\b/i,
  /\b(recovery (e-?mail|phone|codes?|keys?)|app passwords?|access to your [^.]{0,30}accounts?|your [^.]{0,30}account (was|has been|is) (locked|suspended|accessed|compromised|disabled))\b/i,
  /\b\d[\d -]{2,9}\d is your\b[^.]{0,40}\b(code|pin)\b|\byour\b[^.]{0,30}\bcode is\b/i,
  /\bcode\b[^.\d]{0,60}\b\d{3}[- ]?\d{3,5}\b/i,
  /(?<!zip |postal )\b(code|pin)\s*(is|:)\s*(\d[- ]?){4,8}\b/i,
  /(?<!zip |postal )\b(Code|code|CODE)\s*(is|:)\s*(?=[A-Z0-9-]*\d)[A-Z0-9][A-Z0-9-]{3,11}\b/,
  /\b(code|enter|use|type)\b[^.]{0,60}\b(\d ){5,7}\d\b/i,
];
/** Senders that only write about signing in. */
const ACCOUNT_SENDER =
  /@accounts\.google\.com|accountprotection\.microsoft\.com|\b(account-?security|security|verify|verification|auth|authentication|login|sign-?in|passwords?|2fa|duo)(-?(no-?reply|alerts?|notifications?))?@/i;

/** Lines that hold a password, key or card number are taken out; the rest of the email is kept. */
const SECRET_LINE = /\b(passwords?|passwd|pwd|passcode|cvv|api[ _-]?key|secret key|recovery code|routing number|account number)\b|\b(pass|pw|pin|username|user|login)\s*[:=]/i;
const SECRET_KEY = /\b(sk|rk|pk)[-_][\w-]{16,}|\bgh[pousr]_\w{20,}|\bsb_secret_\w+|\beyJ[\w-]{20,}|\bAIza[\w-]{30,}/;
const CARD_NUMBER = /\b(?:\d[ -]?){13,19}\b/;
const LINK = /https?:\/\/[^\s<>)\]"]+/gi;
/** Links that sign someone in, or carry a key. */
const SECRET_LINK = /token|secret|passw|pwd|passcode|magic|verif|confirm|reset|recover|activat|sign-?in|log-?in|oauth|[?&#](code|key|auth|sig|signature|otp|ticket)=/i;
// --- same in both files: end ---

/** One line, without the invisible characters that could hide a word from the patterns. */
const flat = (s: string) => s.normalize("NFKC").replace(/[\u00ad\u034f\u061c\u180e\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, "").replace(/\s+/g, " ");

/** Sign-in codes, password resets, security alerts and sign-in links. These are never kept at all. */
export function isAccountMail(from: string, subject: string, text: string) {
  const all = flat(`${subject} . ${text}`);
  return ACCOUNT_SENDER.test(flat(from)) || hasSecret(subject) || ACCOUNT_MAIL.some((p) => p.test(all));
}

function hasSecret(line: string) {
  const s = flat(line).replace(LINK, " ");
  return SECRET_LINE.test(s) || SECRET_KEY.test(s) || CARD_NUMBER.test(s);
}

/** Takes out lines with a password, key or card number, and links that sign someone in. */
export function removeSecrets(text: string) {
  let labelOnly = false; // "Password:" with the password on the next line.
  return text
    .split("\n")
    .map((line) => {
      if (!line.trim()) return line;
      const secret = labelOnly || hasSecret(line);
      labelOnly = hasSecret(line) && /[:=]\s*$/.test(line);
      if (secret) return "[line removed: may hold a password or key]";
      return line.replace(LINK, (url) => (SECRET_LINK.test(url) || SECRET_KEY.test(url) ? "[link removed]" : url));
    })
    .join("\n");
}
