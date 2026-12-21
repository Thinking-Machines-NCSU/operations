// Set an officer's roles, admin flag, or access. Officers appear after their first sign-in (GitHub officers
// team or Discord Officer role); use this to make the first admin, then admins manage officers in the app.
//
//   npm run officer -- --list
//   npm run officer -- --github octocat --roles president --admin
//   npm run officer -- --discord 123456789012345678 --roles researcher,events
//   npm run officer -- --github octocat --inactive      (blocks sign-in immediately)
//   npm run officer -- --github octocat --active
//
// Reads DATABASE_URL from .env.local.
import { parseArgs } from "node:util";
import postgres from "postgres";

const ROLES = ["president", "researcher", "treasurer", "content_creator", "marketing", "events"];
const { values: a } = parseArgs({
  options: {
    list: { type: "boolean" },
    github: { type: "string" },
    discord: { type: "string" },
    name: { type: "string" },
    email: { type: "string" },
    roles: { type: "string" },
    admin: { type: "boolean" },
    "no-admin": { type: "boolean" },
    active: { type: "boolean" },
    inactive: { type: "boolean" },
  },
});
const fail = (msg) => { console.error(msg); process.exit(1); };
if (!process.env.DATABASE_URL) fail("DATABASE_URL is not set; run through `npm run officer`, which loads .env.local");

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
const show = (o) =>
  `${o.active ? " " : "x"} ${o.name}${o.is_admin ? " (admin)" : ""}  roles=[${o.roles}]  github=${o.github_login ?? "-"}  discord=${o.discord_user_id ?? "-"}`;
try {
  if (a.list) {
    const rows = await sql`select * from officers order by active desc, name`;
    console.log(rows.length ? rows.map(show).join("\n") : "No officers yet. They appear after their first sign-in.");
    process.exit(0);
  }
  if (!a.github && !a.discord) fail("Pick the officer with --github <login> or --discord <user id> (or use --list)");
  const [o] = a.github
    ? await sql`select * from officers where lower(github_login) = ${a.github.toLowerCase()}`
    : await sql`select * from officers where discord_user_id = ${a.discord}`;
  if (!o) fail("No such officer yet. They need to sign in once first (see --list).");

  const roles = a.roles !== undefined ? a.roles.split(",").map((r) => r.trim()).filter(Boolean) : o.roles;
  const bad = roles.filter((r) => !ROLES.includes(r));
  if (bad.length) fail(`Unknown role(s): ${bad.join(", ")}. Use: ${ROLES.join(", ")}`);
  const [saved] = await sql`
    update officers set
      name = ${a.name ?? o.name},
      email = ${a.email ?? o.email},
      roles = ${roles}::club_role[],
      is_admin = ${a.admin ? true : a["no-admin"] ? false : o.is_admin},
      active = ${a.inactive ? false : a.active ? true : o.active},
      updated_at = now()
    where id = ${o.id}
    returning *`;
  console.log(show(saved));
} finally {
  await sql.end();
}
