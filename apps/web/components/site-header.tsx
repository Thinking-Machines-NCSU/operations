import { replyDrafts, type Officer } from "@operations/core";
import { and, count, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { getDb } from "@/lib/db";
import { BASE_PATH } from "@/lib/paths";
import { AccountMenu } from "./account-menu";
import { NavLinks } from "./nav-links";

/** The bar at the top of every page once an officer is signed in. */
export async function SiteHeader({ officer }: { officer: Officer }) {
  const [waiting] = await getDb().select({ n: count() }).from(replyDrafts)
    .where(and(isNull(replyDrafts.runId), inArray(replyDrafts.status, ["draft", "failed", "unknown"])));
  return (
    <div className="site-header">
      <div className="site-header-row">
        <Link href="/" className="site-name">Operations</Link>
        <NavLinks drafts={waiting?.n ?? 0} />
        <AccountMenu name={officer.name}>
          {officer.isAdmin && <Link href="/test">Test runs</Link>}
          {officer.isAdmin && <Link href="/drive">Drive sync</Link>}
          <form action={`${BASE_PATH}/auth/signout`} method="post"><button type="submit">Sign out</button></form>
        </AccountMenu>
      </div>
    </div>
  );
}
