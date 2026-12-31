// Records one online meeting on Discord, from when someone's in the voice channel until everyone has left.
// It says in the channel's chat that it's recording, and doesn't record if it can't.
// Prints no names: these lines end up in a public log. For now the audio is deleted at the end, whatever happens.
import { EndBehaviorType, entersState, joinVoiceChannel, VoiceConnectionStatus } from "@discordjs/voice";
import { ChannelType, Client, Events, GatewayIntentBits, PermissionFlagsBits as Can } from "discord.js";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Track } from "./tracks.mjs";

const CHANNEL = process.env.CHANNEL || "officers", MAX_MS = Number(process.env.MAX_MINUTES || 60) * 60_000;
/** Only checks that it could record. Joins nothing and says nothing. */
const CHECK = process.env.CHECK_ONLY === "1";
const WAIT_MS = 10 * 60_000, EMPTY_MS = 60_000;

const say = (ok, text) => console.log(`${ok ? "PASS" : "FAIL"}  ${text}`);
const note = (text) => console.log(`      ${text}`);
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const dir = mkdtempSync(join(tmpdir(), "meeting-"));
process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
for (const s of ["SIGTERM", "SIGINT", "SIGHUP"]) process.on(s, () => process.exit(1));
class Stop extends Error {}

const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates], allowedMentions: { parse: [] } });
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
  const missing = Object.entries({ "View Channel": Can.ViewChannel, Connect: Can.Connect, "Send Messages": Can.SendMessages }).filter(([, p]) => !may?.has(p)).map(([name]) => name);
  if (missing.length) throw new Stop(`In “${CHANNEL}”, the bot's role still needs: ${missing.join(", ")}`);
  say(true, `Allowed to join “${CHANNEL}” and say it's recording`);
  if (CHECK) return;

  const people = () => channel.guild.voiceStates.cache.filter((v) => v.channelId === channel.id && v.id !== client.user.id && !v.member?.user.bot).size;
  if (!people()) note("Waiting for someone to join the call");
  for (const until = Date.now() + WAIT_MS; !people(); await sleep(1000)) if (Date.now() > until) throw new Stop("Nobody joined the call within 10 minutes");

  await channel.send("🔴 I'm recording this meeting for the club's notes. If you'd rather not be recorded, say so or stay muted.").catch((e) => { throw new Stop(`Couldn't say it's recording, so it didn't record: ${e.code ?? e.name}`); });
  const tracks = new Map(), began = Date.now();
  try {
    const why = await record(channel, people, tracks, began);
    say(true, `Left after ${((Date.now() - began) / 60_000).toFixed(1)} minutes: ${why}`);
  } finally {
    for (const t of tracks.values()) t.close();
    await channel.send("⚪ I've stopped recording.").catch(() => note("Couldn't say it stopped"));
  }
  if (!tracks.size) throw new Stop("Heard nobody. Was anyone talking and not muted?");
  let n = 0;
  for (const t of tracks.values()) say(t.seconds > 0.5 && t.loudest > 500 && t.bad <= t.samples / 320 / 10, `Person ${++n}: ${t.seconds.toFixed(1)}s of speech in ${t.parts.length} stretches, ${t.bad} bad packets`);
}

async function record(channel, people, tracks, began) {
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
    connection.receiver.speaking.on("start", (id) => {
      if (tracks.has(id) || channel.guild.members.cache.get(id)?.user.bot) return;
      const track = new Track(join(dir, `${tracks.size + 1}.pcm`));
      tracks.set(id, track);
      connection.receiver.subscribe(id, { end: { behavior: EndBehaviorType.Manual } }).on("data", (p) => { if (track.fd !== null) track.add(p, Date.now() - began); }).on("error", () => { track.bad++; });
    });
    for (let empty = 0; ; await sleep(1000)) {
      if (lost) return "it was disconnected";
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
