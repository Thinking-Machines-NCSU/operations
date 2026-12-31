// Can this machine join a Discord call as the club's bot and hear people? Usage: node test-call.mjs <voice channel id>
// It listens for a minute, saves what each person said next to this file, and leaves. Nothing is sent anywhere.
import { EndBehaviorType, entersState, joinVoiceChannel, VoiceConnectionStatus } from "@discordjs/voice";
import { Client, Events, GatewayIntentBits, PermissionFlagsBits } from "discord.js";
import OpusScript from "opusscript";
import { writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { wav } from "./wav.mjs";

const LISTEN_S = 60;
const say = (ok, text) => console.log(`${ok ? "PASS" : "FAIL"}  ${text}`);
const stop = (why) => { say(false, why); process.exit(1); };

/** Asked for without showing it, so it isn't in the shell's history or on screen. */
async function askToken() {
  if (process.env.DISCORD_BOT_TOKEN) return process.env.DISCORD_BOT_TOKEN.trim();
  if (!process.stdin.isTTY) stop("Set DISCORD_BOT_TOKEN, or run this in a terminal.");
  const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  const answer = new Promise((done) => rl.question("Bot token (won't show): ", done));
  rl._writeToOutput = () => {};
  const token = (await answer).trim();
  rl.close(); console.log();
  return token;
}

const channelId = process.argv[2];
if (!/^\d{17,20}$/.test(channelId ?? "")) stop("Give a voice channel's id: node test-call.mjs 123456789012345678");
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates] });
const ready = new Promise((done) => client.once(Events.ClientReady, done));
await client.login(await askToken()).catch((e) => stop(`Couldn't sign in to Discord: ${e.code ?? e.name}`));
await ready;
say(true, `Signed in as ${client.user.tag}`);

const channel = await client.channels.fetch(channelId).catch(() => null);
if (!channel?.isVoiceBased()) stop("The bot can't see that voice channel. Check the id, and that its role has View Channel there.");
const may = channel.permissionsFor(client.user);
if (!may?.has([PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect])) stop("The bot's role needs View Channel and Connect in that voice channel.");
say(true, `Allowed to join “${channel.name}”`);

const connection = joinVoiceChannel({ channelId, guildId: channel.guild.id, adapterCreator: channel.guild.voiceAdapterCreator, selfDeaf: false, selfMute: true });
connection.on("error", (e) => console.log(`      ${e.message}`));
// It's only ready once audio traffic (UDP) has made it out and back.
await entersState(connection, VoiceConnectionStatus.Ready, 20_000).catch(() => { connection.destroy(); stop(`Couldn't connect for audio (got as far as "${connection.state.status}"). This network may block UDP.`); });
say(true, `In the call. Say something! Listening for ${LISTEN_S} seconds.`);

const people = new Map();
connection.receiver.speaking.on("start", (id) => {
  if (people.has(id)) return;
  const name = channel.guild.members.cache.get(id)?.displayName ?? id;
  // Discord always sends 48 kHz stereo.
  const person = { name, decoder: new OpusScript(48_000, 2, OpusScript.Application.AUDIO), parts: [], bad: 0 };
  people.set(id, person);
  console.log(`      Hearing ${name}`);
  connection.receiver.subscribe(id, { end: { behavior: EndBehaviorType.Manual } })
    .on("data", (packet) => { try { person.parts.push(Buffer.from(person.decoder.decode(packet))); } catch { person.bad++; } })
    .on("error", () => { person.bad++; });
});
await new Promise((done) => setTimeout(done, LISTEN_S * 1000));
connection.destroy();
await client.destroy();

if (!people.size) stop("Joined, but heard nobody. Was anyone talking and not muted?");
let n = 0;
for (const { name, parts, bad } of people.values()) {
  const pcm = Buffer.concat(parts), seconds = pcm.length / (48_000 * 4);
  let loudest = 0;
  for (let i = 0; i + 1 < pcm.length; i += 2) loudest = Math.max(loudest, Math.abs(pcm.readInt16LE(i)));
  const file = `heard-${++n}.wav`;
  if (parts.length) writeFileSync(new URL(file, import.meta.url), wav(pcm));
  // Audio that couldn't be decrypted comes out as errors or silence.
  say(seconds > 0.5 && loudest > 500 && bad < parts.length / 10, `${name}: ${seconds.toFixed(1)}s of sound, ${bad} bad packets${parts.length ? `, saved as ${file}` : ""}`);
}
console.log("Play the files to be sure they sound right, then delete them.");
process.exit(0);
