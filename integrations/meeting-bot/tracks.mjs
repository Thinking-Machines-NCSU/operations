// What each person said, kept on this machine's disk while the call goes on. Pauses aren't stored: `parts` says when each stretch began.
import OpusScript from "opusscript";
import { closeSync, openSync, writeSync } from "node:fs";

/** What speech-to-text wants: 16 kHz, one channel, 16-bit. */
export const RATE = 16_000;
/** A longer gap than this starts a new stretch. Discord sends a packet every 20 ms while someone talks. */
const GAP_MS = 300;

export class Track {
  decoder = new OpusScript(RATE, 1, OpusScript.Application.VOIP);
  /** at: ms since the recording began. from: where in the file it starts, in samples. */
  parts = [];
  samples = 0; loudest = 0; bad = 0; lastAt = -Infinity;
  constructor(file) { this.file = file; this.fd = openSync(file, "w", 0o600); }
  add(packet, at) {
    let pcm;
    try { pcm = Buffer.from(this.decoder.decode(packet)); } catch { this.bad++; return; }
    if (at - this.lastAt > GAP_MS) this.parts.push({ at: Math.round(at), from: this.samples });
    this.lastAt = at;
    writeSync(this.fd, pcm);
    this.samples += pcm.length / 2;
    for (let i = 0; i + 1 < pcm.length; i += 2) this.loudest = Math.max(this.loudest, Math.abs(pcm.readInt16LE(i)));
  }
  get seconds() { return this.samples / RATE; }
  close() { if (this.fd !== null) closeSync(this.fd); this.fd = null; this.decoder.delete(); }
}
