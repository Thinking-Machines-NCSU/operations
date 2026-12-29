import "server-only";
import { access } from "../access";
import { removeSecrets } from "../private";

// Reads code from the club's repos for the nightly summary: what changed since a commit, or what a new repo holds.
// Nothing read here is saved.

const MAX_FILE = 8000, MAX_TOTAL = 24_000, MAX_FETCHES = 12;
const READABLE = /\.(ipynb|py|r|rmd|jl|m|js|jsx|ts|tsx|c|cc|cpp|h|hpp|cu|rs|go|java|kt|swift|sh|slurm|sbatch|sql|html|css|md|txt|tex|toml|ya?ml)$|(^|\/)(dockerfile|makefile|readme)$/i;
const SKIP = /(^|\/)(node_modules|dist|build|out|vendor|\.git|\.next|venv|\.venv|__pycache__|\.ipynb_checkpoints|wandb|data|datasets?)\/|(^|\/)(package-lock\.json|.*\.lock|.*\.min\.\w+|.*lock\.ya?ml)$/i;
/** Never opened, whatever they hold. */
const PRIVATE = /(^|\/)\.env|secret|credential|password|passwd|token|\.pem$|\.key$|id_rsa/i;

export class GitHubError extends Error { constructor(readonly status: number) { super(`GitHub ${status}`); } }

async function get(path: string, raw = false): Promise<unknown> {
  const res = await fetch(`https://api.github.com/repos/${access.githubOrg}/${path}`, {
    headers: { Authorization: `Bearer ${process.env.GITHUB_READ_TOKEN}`, Accept: raw ? "application/vnd.github.raw+json" : "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "club-operations-agent/1.0" },
    cache: "no-store", signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) throw new GitHubError(res.status);
  return raw ? res.text() : res.json();
}

const joined = (v: unknown) => (Array.isArray(v) ? v.join("") : typeof v === "string" ? v : "");

/** A notebook's text, code and short printed results. Pictures and long output are left out. */
export function notebookText(json: string) {
  type Output = { text?: unknown; data?: Record<string, unknown>; ename?: string; evalue?: string };
  let cells: { cell_type?: string; source?: unknown; outputs?: Output[] }[];
  try {
    cells = (JSON.parse(json) as { cells?: typeof cells }).cells ?? [];
  } catch {
    return "";
  }
  return cells.map((c) => {
    const source = joined(c.source).trim();
    const shown = (c.outputs ?? []).map((o) => (o.ename ? `${o.ename}: ${o.evalue ?? ""}` : joined(o.text) || joined(o.data?.["text/plain"]) || (o.data?.["image/png"] ? "[picture]" : "")).trim().slice(0, 400)).filter(Boolean).join("\n").slice(0, 800);
    return !source && !shown ? "" : `${c.cell_type === "markdown" ? "[text]" : "[code]"} ${source || "(empty)"}${shown ? `\n[output] ${shown}` : ""}`;
  }).filter(Boolean).join("\n");
}

const usable = (path: string) => READABLE.test(path) && !SKIP.test(path) && !PRIVATE.test(path);
const file = (repo: string, path: string, at: string) => get(`${encodeURIComponent(repo)}/contents/${path.split("/").map(encodeURIComponent).join("/")}?ref=${at}`, true) as Promise<string>;

/** Puts files together until there's enough to read. */
async function gather(files: { path: string; note: string; read: () => Promise<string> }[]) {
  const parts: string[] = [], left: string[] = [];
  let size = 0, fetched = 0;
  for (const f of files) {
    if (size >= MAX_TOTAL || fetched >= MAX_FETCHES) { left.push(f.path); continue; }
    fetched++;
    const text = removeSecrets((await f.read().catch(() => "")).replace(/\u0000/g, "")).trim();
    if (!text) { left.push(f.path); continue; }
    const cut = text.slice(0, Math.min(MAX_FILE, MAX_TOTAL - size));
    parts.push(`=== ${f.path} (${f.note})\n${cut}${cut.length < text.length ? "\n[cut off]" : ""}`);
    size += cut.length;
  }
  return [...parts, left.length ? `Not shown: ${left.slice(0, 30).join(", ")}${left.length > 30 ? ` and ${left.length - 30} more` : ""}` : ""].filter(Boolean).join("\n\n");
}

async function wholeRepo(repo: string, head: string) {
  const { tree = [] } = (await get(`${encodeURIComponent(repo)}/git/trees/${head}?recursive=1`)) as { tree?: { path: string; type: string; size?: number }[] };
  const blobs = tree.filter((t) => t.type === "blob" && !SKIP.test(t.path) && !PRIVATE.test(t.path));
  // The readme and notebooks say the most about what something is.
  const rank = (p: string) => (/(^|\/)readme/i.test(p) ? 0 : /\.ipynb$/i.test(p) ? 1 : /\.(md|txt)$/i.test(p) ? 3 : 2) + p.split("/").length / 10;
  const readable = blobs.filter((t) => usable(t.path) && (t.size ?? 0) < 5_000_000).sort((a, b) => rank(a.path) - rank(b.path));
  const text = await gather(readable.map(({ path }) => ({ path, note: "as it is now", read: async () => { const t = await file(repo, path, head); return /\.ipynb$/i.test(path) ? notebookText(t) : t; } })));
  const rest = blobs.filter((t) => !readable.includes(t)).map((t) => t.path);
  return text || rest.length ? `This is the first look at this repo.\n\n${text}${rest.length ? `\n\nOther files: ${rest.slice(0, 30).join(", ")}` : ""}` : "";
}

/** What changed between two commits, or the whole repo if there's nothing to compare with. Empty if nothing worth reading. */
export async function readChanges(repo: string, base: string | null, head: string): Promise<string> {
  if (!base) return wholeRepo(repo, head);
  type Changed = { filename: string; status: string; patch?: string };
  let files: Changed[];
  try {
    files = ((await get(`${encodeURIComponent(repo)}/compare/${base}...${head}`)) as { files?: Changed[] }).files ?? [];
  } catch (e) {
    // The old commit is gone after a force push.
    if (e instanceof GitHubError && e.status === 404) return wholeRepo(repo, head);
    throw e;
  }
  const seen = files.filter((f) => !SKIP.test(f.filename) && !PRIVATE.test(f.filename));
  const readable = seen.filter((f) => usable(f.filename) && f.status !== "removed");
  const text = await gather(readable.map((f) => {
    const notebook = /\.ipynb$/i.test(f.filename); // Their diffs are mostly formatting, so read how they are now.
    return { path: f.filename, note: notebook ? `${f.status}; the whole notebook as it is now` : `${f.status}; + added, - removed`, read: async () => (notebook ? notebookText(await file(repo, f.filename, head)) : (f.patch ?? "")) };
  }));
  const rest = seen.filter((f) => !readable.includes(f)).map((f) => `${f.filename} (${f.status})`);
  return [text, rest.length ? `Other files: ${rest.slice(0, 30).join(", ")}` : ""].filter(Boolean).join("\n\n");
}
