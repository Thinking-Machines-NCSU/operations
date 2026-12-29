import "server-only";
import { removeSecrets, tidy } from "../private";

/** The website passes requests on up to about 4.5 MB. */
export const MAX_FILE_BYTES = 4_000_000;
/** What the agent reads of one file: about 10,000 tokens. */
export const MAX_FILE_CHARS = 40_000;
const TEXT = /\.(txt|md|markdown|csv|tsv|json|ics|eml|html?|vtt|srt|log)$/i;

/** Its message is written for the officer. */
export class FileError extends Error {}

/** The words in a file an officer dropped in, without any logins. The file itself isn't kept. */
export async function fileText(file: File): Promise<string> {
  if (file.size > MAX_FILE_BYTES) throw new FileError("That file is over 4 MB. Try a smaller one, or put it in the club's Drive.");
  const text = tidy(removeSecrets(await words(file)));
  if (!text) throw new FileError("I couldn't find any text in that file. If it's a scan or a photo, I can't read those yet.");
  return text.length > MAX_FILE_CHARS ? `${text.slice(0, MAX_FILE_CHARS)}\n[The rest was too long to read.]` : text;
}

async function words(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const isPdf = /\.pdf$/i.test(file.name), isWord = /\.docx$/i.test(file.name);
  if (isPdf || isWord) {
    try {
      if (isPdf) return (await (await import("unpdf")).extractText(bytes, { mergePages: true })).text;
      return (await (await import("mammoth")).default.extractRawText({ buffer: Buffer.from(bytes) })).value;
    } catch (e) {
      console.error("could not read a dropped file:", e instanceof Error ? e.name : "unknown");
      throw new FileError("I couldn't open that file. It may be damaged or have a password.");
    }
  }
  if (!TEXT.test(file.name) || bytes.includes(0)) throw new FileError("I can read PDF, Word (.docx) and text files. Photos, slides and other files don't work yet.");
  return new TextDecoder().decode(bytes);
}
