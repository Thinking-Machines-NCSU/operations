// Hands each turn to the club's app, which writes it out and keeps only the words.

const URL_ = `${process.env.APP_URL || "https://www.thinkingmachinesncsu.org/ops"}/api/recordings`;
const AT_ONCE = 3, TRIES = 6;
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

export class Refused extends Error { constructor(status, why) { super(why); this.status = status; } }

export class App {
  queue = []; busy = 0; n = 0; saved = 0; lost = 0;
  /** Someone deleted the recording, or it ran too long. */
  gone = false;
  constructor(secret) { this.secret = secret; }

  async ask(body) {
    const res = await fetch(URL_, { method: "POST", redirect: "error", headers: { authorization: `Bearer ${this.secret}`, "content-type": "application/json" }, body: JSON.stringify(body), signal: AbortSignal.timeout(65_000) });
    const answer = await res.json().catch(() => ({}));
    if (!res.ok) throw new Refused(res.status, answer.error ?? `HTTP ${res.status}`);
    return answer;
  }
  async start(channel) { this.id = (await this.ask({ do: "start", channel })).id; }
  add(turn) { this.queue.push({ ...turn, n: this.n++ }); this.next(); }

  next() {
    while (this.busy < AT_ONCE && this.queue.length) {
      const turn = this.queue.shift();
      this.busy++;
      this.send(turn).finally(() => { this.busy--; this.next(); });
    }
  }
  async send({ wav, ...turn }) {
    const body = { do: "spoken", id: this.id, ...turn, wav: wav.toString("base64") };
    for (let i = 0; i < TRIES && !this.gone; i++) {
      try { await this.ask(body); this.saved++; return; } catch (e) {
        if (e instanceof Refused && e.status === 404) this.gone = true;
        // Anything else it refuses won't be better the next time.
        if (e instanceof Refused && e.status < 500 && e.status !== 429) break;
        if (i < TRIES - 1) await sleep(1000 * 2 ** i);
      }
    }
    this.lost++;
  }
  /** Waits until everything's been sent, then says the meeting is over. */
  async finish(within) {
    for (const until = Date.now() + within; (this.busy || this.queue.length) && Date.now() < until; ) await sleep(200);
    this.lost += this.busy + this.queue.length;
    this.queue = [];
    if (!this.gone) await this.ask({ do: "end", id: this.id }).catch(() => {});
  }
}
