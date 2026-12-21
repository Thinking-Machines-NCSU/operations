// Add or update an officer on the allowlist. Used to create the first admin before anyone can sign in;
// after that, admins manage officers in the app.
//
//   npm run officer:add -- --name "Ada Lovelace" --email unityid@ncsu.edu --roles president --admin
//   npm run officer:add -- --email unityid@ncsu.edu --roles researcher,events --discord 123456789012345678
//   npm run officer:add -- --email unityid@ncsu.edu --inactive
//
// Reads DATABASE_URL from .env.local. Re-running with the same email updates that officer.
import { parseArgs } from "node:util";
import postgres from "postgres";

const ROLES = ["president", "researcher", "treasurer", "content_creator", "marketing", "events"];

const { values: a } = parseArgs({
  options: {
    name: { type: "string" },
    email: { type: "string" },
    roles: { type: "string" },
    discord: { type: "string" },
    admin: { type: "boolean" },
    inactive: { type: "boolean" },
  },
});

const fail = (msg) => { console.error(msg); process.exit(1); };
const email = a.email?.trim().toLowerCase();
if (!email?.endsWith("@ncsu.edu")) fail("--email must be an @ncsu.edu address");
const roles = a.roles ? a.roles.split(",").map((r) => r.trim()).filter(Boolean) : undefined;
const bad = roles?.filter((r) => !ROLES.includes(r));
if (bad?.length) fail(`Unknown role(s): ${bad.join(", ")}. Use: ${ROLES.join(", ")}`);
if (!process.env.DATABASE_URL) fail("DATABASE_URL is not set; run through `npm run officer:add`, which loads .env.local");

const sql = postgres(process.env.DATABASE_URL, { prepare: false, max: 1 });
try {
  const [existing] = await sql`select * from officers where lower(email) = ${email}`;
  if (!existing && !a.name) fail("New officer: --name is required");
  const row = {
    name: a.name ?? existing.name,
    email,
    roles: roles ?? existing?.roles ?? [],
    discord_user_id: a.discord ?? existing?.discord_user_id ?? null,
    is_admin: a.admin ?? existing?.is_admin ?? false,
    active: a.inactive ? false : true,
  };
  const [saved] = await sql`
    insert into officers (name, email, roles, discord_user_id, is_admin, active)
    values (${row.name}, ${row.email}, ${row.roles}::club_role[], ${row.discord_user_id}, ${row.is_admin}, ${row.active})
    on conflict (lower(email)) do update set
      name = excluded.name, roles = excluded.roles, discord_user_id = excluded.discord_user_id,
      is_admin = excluded.is_admin, active = excluded.active, updated_at = now()
    returning name, email, roles, is_admin, active`;
  console.log(`${existing ? "Updated" : "Added"}: ${saved.name} <${saved.email}> roles=[${saved.roles}] admin=${saved.is_admin} active=${saved.active}`);
} finally {
  await sql.end();
}
