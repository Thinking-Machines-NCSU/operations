import "server-only";

/**
 * Who counts as an officer. Org/team/guild ids aren't secret, so they have defaults here; env vars override
 * them (e.g. to point a preview at a test server). The Officer role id must be set.
 */
export const access = {
  githubOrg: process.env.GITHUB_ORG || "Thinking-Machines-NCSU",
  githubTeam: process.env.GITHUB_OFFICER_TEAM || "officers",
  discordGuildId: process.env.DISCORD_GUILD_ID || "1485449846105313423",
  get discordOfficerRoleId() { return process.env.DISCORD_OFFICER_ROLE_ID ?? ""; },
  /** A session older than this re-checks team/role membership (signs in again). Bounds how long a removal takes. */
  reverifyAfterMs: 7 * 24 * 60 * 60 * 1000,
};

export type Provider = "github" | "discord";

/** The person's identity in the provider, once membership is confirmed. */
export type VerifiedIdentity = {
  provider: Provider;
  providerUserId: string;
  login?: string;
  name: string;
  email?: string;
  avatarUrl?: string;
};

export type AccessResult = { ok: true; identity: VerifiedIdentity } | { ok: false; error: AccessError };
export type AccessError = "not_officer" | "github_org_blocked" | "discord_not_member" | "provider_error";

type Meta = Record<string, unknown>;
const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

/**
 * GitHub: the user's own token (scope read:org) asks whether they're an active member of the officers team.
 * 404 means not a member, or the org hasn't approved this OAuth app (third-party access restrictions).
 */
export async function checkGitHub(token: string, meta: Meta): Promise<AccessResult> {
  const gh = (path: string) =>
    fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${token}`, Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
      cache: "no-store",
    });
  const userRes = await gh("/user");
  if (!userRes.ok) return { ok: false, error: "provider_error" };
  const user = (await userRes.json()) as { id: number; login: string; name?: string | null; email?: string | null; avatar_url?: string };

  const res = await gh(`/orgs/${access.githubOrg}/teams/${access.githubTeam}/memberships/${user.login}`);
  if (res.status === 403) return { ok: false, error: "github_org_blocked" };
  if (res.status === 404) {
    // Distinguish "not on the team" from "org blocks this app": an org member who can't see the team is the latter.
    const org = await gh(`/user/memberships/orgs/${access.githubOrg}`);
    return { ok: false, error: org.status === 403 ? "github_org_blocked" : "not_officer" };
  }
  if (!res.ok) return { ok: false, error: "provider_error" };
  const membership = (await res.json()) as { state?: string };
  if (membership.state !== "active") return { ok: false, error: "not_officer" };

  return {
    ok: true,
    identity: {
      provider: "github",
      providerUserId: String(user.id),
      login: user.login,
      name: user.name || str(meta.full_name) || user.login,
      email: user.email ?? str(meta.email),
      avatarUrl: user.avatar_url ?? str(meta.avatar_url),
    },
  };
}

/** Discord: the user's own token (scope guilds.members.read) reads their member record in the club server. */
export async function checkDiscord(token: string, meta: Meta): Promise<AccessResult> {
  if (!access.discordOfficerRoleId) return { ok: false, error: "provider_error" };
  const res = await fetch(`https://discord.com/api/v10/users/@me/guilds/${access.discordGuildId}/member`, {
    headers: { Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (res.status === 404) return { ok: false, error: "discord_not_member" };
  if (!res.ok) return { ok: false, error: "provider_error" };
  const member = (await res.json()) as {
    roles: string[];
    nick?: string | null;
    user?: { id: string; username: string; global_name?: string | null; avatar?: string | null };
  };
  if (!member.roles.includes(access.discordOfficerRoleId) || !member.user) return { ok: false, error: "not_officer" };
  const u = member.user;
  return {
    ok: true,
    identity: {
      provider: "discord",
      providerUserId: u.id,
      login: u.username,
      name: member.nick || u.global_name || u.username,
      email: str(meta.email),
      avatarUrl: u.avatar ? `https://cdn.discordapp.com/avatars/${u.id}/${u.avatar}.png` : str(meta.avatar_url),
    },
  };
}
