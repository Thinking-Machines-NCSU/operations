import { getOfficer } from "@/lib/auth";
import { itemDetails } from "@/lib/item-details";

/** What an item's sidebar shows beyond what the page already has. Officers only, like the pages. */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const headers = { "cache-control": "private, no-store" };
  if (!(await getOfficer())) return Response.json({ error: "signed out" }, { status: 401, headers });
  const details = await itemDetails((await params).id);
  return details ? Response.json(details, { headers }) : Response.json({ error: "not found" }, { status: 404, headers });
}
