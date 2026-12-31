// What each person said, one turn at a time. A turn ends when they pause, so everyone's can be put in order by when they began.
// It's only ever in memory, and gone once it's been handed on.
import OpusScript from "opusscript";

/** What speech-to-text wants: 16 kHz, one channel, 16-bit. */
export const RATE = 16_000;
/** Discord sends a packet every 20 ms while someone talks, and nothing when they don't. */
const PAUSE_MS = 1500;
/** Someone who keeps talking is cut at their next breath after this long, or at the latest after LONGEST_MS. */
const LONG_MS = 30_000, BREATH_MS = 200, LONGEST_MS = 85_000;
/** Less than this is a cough or a click. Speech-to-text makes up words for those. */
const SHORTEST_S = 0.3, QUIET = 300;
/** Silence added around each turn. Discord cuts in right at the first sound, and speech-to-text often misses a word at the very edge. */
const EDGE = Buffer.alloc(RATE * 0.3 * 2);

export class Person {
  decoder = new OpusScript(RATE, 1, OpusScript.Application.VOIP);
  turn = null;
  seconds = 0; turns = 0; packets = 0; bad = 0; loudest = 0;
  /** done({ at, wav }) gets each finished turn. */
  constructor(done) { this.done = done; }

  /** at: ms since the recording began. */
  add(packet, at) {
    this.packets++;
    let pcm;
    try { pcm = Buffer.from(this.decoder.decode(packet)); } catch { this.bad++; return; }
    this.check(at);
    const t = (this.turn ??= { at: Math.round(at), last: at, parts: [], samples: 0, spoken: 0, loudest: 0 });
    // Short pauses are kept, so it sounds the way they said it.
    const quiet = Math.round(((at - t.at) / 1000) * RATE) - t.samples;
    if (at - t.last > BREATH_MS && quiet > 0) { t.parts.push(Buffer.alloc(quiet * 2)); t.samples += quiet; }
    t.last = at;
    t.parts.push(pcm); t.samples += pcm.length / 2; t.spoken += pcm.length / 2;
    for (let i = 0; i + 1 < pcm.length; i += 2) t.loudest = Math.max(t.loudest, Math.abs(pcm.readInt16LE(i)));
  }
  /** Ends their turn if they've stopped. Called every so often, because silence sends nothing. */
  check(now) {
    const t = this.turn;
    if (!t) return;
    const gap = now - t.last, long = Math.max(now - t.at, (t.samples / RATE) * 1000);
    if (gap > PAUSE_MS || (gap > BREATH_MS && long > LONG_MS) || long > LONGEST_MS) this.end();
  }
  end() {
    const t = this.turn;
    this.turn = null;
    if (!t || t.spoken / RATE < SHORTEST_S || t.loudest < QUIET) return;
    this.turns++; this.seconds += t.spoken / RATE; this.loudest = Math.max(this.loudest, t.loudest);
    this.done({ at: t.at, wav: wav([EDGE, ...t.parts, EDGE]) });
  }
}

function wav(parts) {
  const pcm = Buffer.concat(parts), h = Buffer.alloc(44);
  h.write("RIFF", 0); h.writeUInt32LE(36 + pcm.length, 4); h.write("WAVEfmt ", 8); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34); h.write("data", 36); h.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([h, pcm]);
}
