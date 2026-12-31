// Records one online meeting on Discord, from when someone's in the voice channel until everyone has left.
// It posts nothing: people see it in the call, and whoever starts it tells them it's recording.
// Each turn goes to the club's app as it ends. Audio is never saved, and without MEETING_BOT_SECRET it only counts what it heard.
// Prints no names: these lines end up in a public log.
import { EndBehaviorType, entersState, joinVoiceChannel, VoiceConnectionStatus } from "@discordjs/voice";
import { ChannelType, Client, Events, GatewayIntentBits, PermissionFlagsBits as Can } from "discord.js";
import { App } from "./app.mjs";
import { Person } from "./turns.mjs";

const CHANNEL = process.env.CHANNEL || "officers", MAX_MS = Number(process.env.MAX_MINUTES || 120) * 60_000;
/** Only checks that it could record. Joins nothing. */
const CHECK = process.env.CHECK_ONLY === "1";
const WAIT_MS = 10 * 60_000, EMPTY_MS = 60_000, FINISH_MS = 5 * 60_000;
const app = process.env.MEETING_BOT_SECRET?.trim() ? new App(process.env.MEETING_BOT_SECRET.trim()) : null;

const say = (ok, text) => console.log(`${ok ? "PASS" : "FAIL"}  ${text}`);
const note = (text) => console.log(`      ${text}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
class Stop extends Error {}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
client.on("error", (e) => note(`Discord: ${e.code ?? e.name}`));

async function main() {
  const ready = new Promise((done) => client.once(Events.ClientReady, done));
  await client.login(process.env.DISCORD_BOT_TOKEN?.trim()).catch((e) => { throw new Stop(`Couldn't sign in to Discord: ${e.code ?? e.name}`); });
  delete process.env.DISCORD_BOT_TOKEN;
  await ready;
  say(true, "Signed in to Discord");

  const found = client.guilds.cache.flatMap((g) => g.channels.cache.filter((c) => c.type === ChannelType.GuildVoice && c.name.toLowerCase() === CHANNEL.toLowerCase()));
  if (found.size !== 1) throw new Stop(`Found ${found.size} voice channels called “${CHANNEL}” that the bot can see`);
  const channel = found.first(), may = channel.permissionsFor(client.user);
  const missing = Object.entries({ "View Channel": Can.ViewChannel, Connect: Can.Connect }).filter(([, p]) => !may?.has(p)).map(([name]) => name);
  if (missing.length) throw new Stop(`In “${CHANNEL}”, the bot's role still needs: ${missing.join(", ")}`);
  say(true, `Allowed to join “${CHANNEL}”`);
  if (app) await app.ask({ do: "check" }).then(() => say(true, "The club's app is ready for the transcript"), (e) => { throw new Stop(`The club's app isn't ready for the transcript: ${e.message}`); });
  else note("MEETING_BOT_SECRET isn't set, so nothing will be written out");
  if (CHECK) return;

  const people = () => channel.guild.voiceStates.cache.filter((v) => v.channelId === channel.id && v.id !== client.user.id && !v.member?.user.bot).size;
  if (!people()) note("Waiting for someone to join the call");
  for (const until = Date.now() + WAIT_MS; !people(); await sleep(1000)) if (Date.now() > until) throw new Stop("Nobody joined the call within 10 minutes");

  const heard = new Map(), began = Date.now();
  if (app) await app.start(channel.name).catch((e) => { throw new Stop(`The club's app didn't start a transcript, so it didn't record: ${e.message}`); });
  try {
    const why = await record(channel, people, heard, began);
    say(true, `Left after ${((Date.now() - began) / 60_000).toFixed(1)} minutes: ${why}`);
  } finally {
    for (const p of heard.values()) p.end();
    await app?.finish(FINISH_MS);
  }
  if (!heard.size) throw new Stop("Heard nobody. Was anyone talking and not muted?");
  let n = 0;
  for (const p of heard.values()) say(p.seconds > 0.5 && p.loudest > 500 && p.bad <= p.packets / 10, `Person ${++n}: ${p.seconds.toFixed(1)}s of speech in ${p.turns} turns, ${p.bad} bad packets`);
  if (app) say(!app.lost, `Wrote out ${app.saved} turns${app.lost ? `, and lost ${app.lost}` : ""}`);
}

async function record(channel, people, heard, began) {
  const connection = joinVoiceChannel({ channelId: channel.id, guildId: channel.guild.id, adapterCreator: channel.guild.voiceAdapterCreator, selfDeaf: false, selfMute: true });
  let lost = false;
  connection.on("error", (e) => note(`Voice: ${e.name}`));
  connection.on(VoiceConnectionStatus.Disconnected, async () => {
    // Discord moves calls between servers now and then. Anything else means it was removed.
    try { await Promise.race([VoiceConnectionStatus.Signalling, VoiceConnectionStatus.Connecting].map((s) => entersState(connection, s, 5000))); } catch { lost = true; }
  });
  try {
    await entersState(connection, VoiceConnectionStatus.Ready, 20_000).catch(() => { throw new Stop(`Couldn't connect to the call's audio (got as far as “${connection.state.status}”)`); });
    say(true, "In the call and recording");
    const { receiver } = connection;
    // One packet it can't unlock ends the stream, so listen again the next time they speak.
    const listen = (id, person) => receiver.subscribe(id, { end: { behavior: EndBehaviorType.Manual } }).on("data", (p) => person.add(p, Date.now() - began)).on("error", () => { person.bad++; });
    receiver.speaking.on("start", (id) => {
      if (heard.has(id) && !receiver.subscriptions.has(id)) listen(id, heard.get(id));
      const member = channel.guild.voiceStates.cache.get(id)?.member ?? channel.guild.members.cache.get(id);
      if (heard.has(id) || member?.user.bot) return;
      const person = new Person((turn) => app?.add({ ...turn, who: id, name: (member?.displayName ?? "Someone").slice(0, 100) }));
      heard.set(id, person);
      listen(id, person);
    });
    for (let empty = 0; ; await sleep(500)) {
      for (const p of heard.values()) p.check(Date.now() - began);
      if (lost) return "it was disconnected";
      if (app?.gone) return "the recording was deleted in the app";
      if (Date.now() - began > MAX_MS) return "time was up";
      if (people()) empty = 0; else if (!empty) empty = Date.now(); else if (Date.now() - empty > EMPTY_MS) return "everyone had left";
    }
  } finally {
    if (connection.state.status !== VoiceConnectionStatus.Destroyed) connection.destroy();
  }
}

let code = 0;
try { await main(); } catch (e) { code = 1; say(false, e instanceof Stop ? e.message : `Something broke: ${e?.name} ${e?.code ?? ""}`); if (!(e instanceof Stop)) console.log(String(e?.stack).split("\n").slice(1, 4).join("\n")); }
await client.destroy();
process.exit(code);
