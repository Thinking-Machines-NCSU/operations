import "server-only";
import { captures, officers, type Capture } from "@operations/core";
import { eq } from "drizzle-orm";
import { access } from "../access";
import { getDb } from "../db";
import { removeSecrets } from "../private";

// Handles what GitHub's organization webhook sends the moment something happens: pushes, pull requests, issues and
// releases. Each becomes one message, like a Discord message or a doc change. Code itself is never saved.

export const GITHUB_CHANNEL = "github";
/** Could be a club member who isn't in the organization, or a stranger: GitHub can't tell us. */
const UNKNOWN = " · by someone not in the club's GitHub organization";
export const isUnknownOnGitHub = (c: Pick<Capture, "source" | "context">) => c.source === "github" && (c.context ?? "").endsWith(UNKNOWN);
/** Work on this app would drown out the club's own projects. */
const SKIP_REPOS = ["operations"];
const MAX_TEXT = 3000, MAX_COMMITS = 20, MAX_FILES = 12;

type Json = Record<string, unknown>;
const obj = (v: unknown): Json => (v && typeof v === "object" && !Array.isArray(v) ? (v as Json) : {});
const list = (v: unknown) => (Array.isArray(v) ? v.map(obj) : []);
const str = (v: unknown, max = 300) => (typeof v === "string" ? v.slice(0, max) : "");
const strings = (v: unknown) => (Array.isArray(v) ? v.filter((s): s is string => typeof s === "string") : []);
const oneLine = (s: string) => s.replace(/\s+/g, " ").trim();
const body = (v: unknown) => { const t = str(v, 20_000).replace(/<!--[^]*?-->/g, "").replace(/\r/g, "").trim(); return t.length > MAX_TEXT ? `${t.slice(0, MAX_TEXT)}…` : t; };

type Note = { ref: string; where: string; text: string; url: string; /** Who wrote it, if it could be anyone. Null when only people with write access can do it. */ writer: { id: string; association: string } | null };

function pushed(p: Json, repo: string): Note | null {
  const ref = str(p.ref);
  // Tags, and branches being deleted. A merge repeats commits that were already pushed, so only new ones count.
  if (!ref.startsWith("refs/heads/") || p.deleted === true) return null;
  const commits = list(p.commits).filter((c) => c.distinct !== false);
  if (!commits.length) return null;
  const files = [...new Set(commits.flatMap((c) => [...strings(c.added), ...strings(c.modified), ...strings(c.removed)]))];
  const said = commits.slice(0, MAX_COMMITS).map((c) => `- ${oneLine(str(c.message, 2000).split("\n")[0]!).slice(0, 300)}${str(obj(c.author).name) ? ` (${oneLine(str(obj(c.author).name, 80))})` : ""}`);
  return {
    ref: `push:${repo}:${ref}:${str(p.after)}`, where: `${repo}, branch ${ref.slice(11)}`, url: str(p.compare, 1000), writer: null,
    text: [
      `Pushed ${commits.length} commit${commits.length === 1 ? "" : "s"}:`, ...said, commits.length > MAX_COMMITS ? `- and ${commits.length - MAX_COMMITS} more` : "",
      files.length ? `Files: ${files.slice(0, MAX_FILES).map((f) => f.slice(0, 200)).join(", ")}${files.length > MAX_FILES ? ` and ${files.length - MAX_FILES} more` : ""}` : "",
    ].filter(Boolean).join("\n"),
  };
}

function discussed(p: Json, repo: string, kind: "pull request" | "issue"): Note | null {
  const action = str(p.action, 40);
  if (!["opened", "closed", "reopened"].includes(action)) return null;
  const it = obj(kind === "issue" ? p.issue : p.pull_request);
  const merged = it.merged === true;
  const did = action === "closed" && merged ? "Merged" : action === "closed" && it.state_reason === "not_planned" ? "Closed as not planned:" : `${action[0]!.toUpperCase()}${action.slice(1)}`;
  const people = list(it.assignees).map((a) => str(a.login, 80)).filter(Boolean);
  return {
    ref: `${kind}:${repo}:${String(it.number)}:${action}:${str(it.updated_at)}`, where: repo, url: str(it.html_url, 1000),
    // Merging means someone with write access looked at it.
    writer: merged ? null : { id: String(obj(it.user).id ?? ""), association: str(it.author_association) },
    text: [`${did} ${kind} #${String(it.number)}: ${oneLine(str(it.title, 300))}`, people.length ? `Assigned to: ${people.join(", ")}` : "", action === "opened" ? body(it.body) : ""].filter(Boolean).join("\n"),
  };
}

function released(p: Json, repo: string): Note | null {
  const r = obj(p.release);
  if (p.action !== "published") return null;
  return { ref: `release:${repo}:${String(r.id)}`, where: repo, url: str(r.html_url, 1000), writer: null, text: [`Released ${oneLine(str(r.name) || str(r.tag_name))}`, body(r.body)].filter(Boolean).join("\n") };
}

/** Saves one event. Returns why it was left out, if it was, which GitHub shows next to the delivery. */
export async function handleGitHub(event: string, payload: unknown): Promise<{ ok: true; saved: boolean; why?: string }> {
  const p = obj(payload);
  const skip = (why: string) => ({ ok: true as const, saved: false, why });
  if (event === "ping") return skip("Connected.");
  if (str(obj(p.organization).login).toLowerCase() !== access.githubOrg.toLowerCase()) return skip("Not the club's organization.");
  const repo = str(obj(p.repository).name, 100), sender = obj(p.sender);
  if (!repo || SKIP_REPOS.includes(repo.toLowerCase())) return skip("This repo is left out.");
  if (sender.type === "Bot") return skip("Made by a bot.");

  const note = event === "push" ? pushed(p, repo) : event === "pull_request" ? discussed(p, repo, "pull request") : event === "issues" ? discussed(p, repo, "issue") : event === "release" ? released(p, repo) : null;
  if (!note) return skip("Nothing to save.");
  const officerWith = async (id: string) => (id ? (await getDb().select({ name: officers.name }).from(officers).where(eq(officers.githubUserId, id)))[0] : undefined);
  // On a public repo anyone can open an issue. Those are marked, so the agents don't take them for an officer's words.
  const unknown = note.writer && !["OWNER", "MEMBER", "COLLABORATOR"].includes(note.writer.association) && !(await officerWith(note.writer.id));

  const officer = await officerWith(String(sender.id ?? ""));
  const saved = await getDb().insert(captures).values({
    source: "github", externalRef: note.ref.slice(0, 500), channelId: GITHUB_CHANNEL, author: officer?.name ?? (str(sender.login, 80) || null),
    context: `${`GitHub ${note.where}`.slice(0, 300)}${unknown ? UNKNOWN : ""}`, text: removeSecrets(note.text).replace(/\u0000/g, ""), url: note.url.startsWith("https://github.com/") ? note.url : null, postedAt: new Date(),
  }).onConflictDoNothing().returning({ id: captures.id });
  return saved.length ? { ok: true, saved: true } : skip("Already saved.");
}
