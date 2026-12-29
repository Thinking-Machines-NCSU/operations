import { env } from "@/lib/env";
import { endpointUrl } from "@/lib/mcp/auth";

/** Tells an agent where to sign in (RFC 9728). Public. The 401 from /api/mcp points here. */
export async function GET() {
  return Response.json({
    resource: (await endpointUrl()).toString(),
    resource_name: "Thinking Machines operations",
    authorization_servers: [`${env.supabaseUrl.replace(/\/$/, "")}/auth/v1`],
    bearer_methods_supported: ["header"],
    scopes_supported: ["email"],
  }, { headers: { "access-control-allow-origin": "*", "cache-control": "public, max-age=300" } });
}
