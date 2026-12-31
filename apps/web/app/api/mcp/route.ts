import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { checkAgent, metadataUrl } from "@/lib/mcp/auth";
import { createClubServer } from "@/lib/mcp/server";

export const maxDuration = 60;

/** Where officers' own agents reach the club. Every request is checked on its own; nothing is kept between them. */
export async function POST(request: Request) {
  const checked = await checkAgent(request);
  if (!checked.session && checked.reason === "signed_out") {
    return Response.json({ error: "Sign in to use this." }, {
      status: 401, headers: { "www-authenticate": `Bearer resource_metadata="${await metadataUrl()}"`, "cache-control": "no-store" },
    });
  }
  if (!checked.session && checked.reason === "not_officer") return Response.json({ error: "That account isn't an officer." }, { status: 403, headers: { "cache-control": "no-store" } });
  // Someone due for their weekly sign-in stays connected, but every tool asks them to sign in first.
  const server = createClubServer(checked.session, { sends: true });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await server.connect(transport);
  const response = await transport.handleRequest(request);
  response.headers.set("cache-control", "private, no-store");
  return response;
}

const notAllowed = () => new Response(null, { status: 405, headers: { allow: "POST" } });
export const GET = notAllowed;
export const DELETE = notAllowed;
