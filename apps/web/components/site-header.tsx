import { replyDrafts, type Officer } from "@operations/core";
import { and, count, inArray, isNull } from "drizzle-orm";
import Link from "next/link";
import { Suspense } from "react";
import { getDb } from "@/lib/db";
import { BASE_PATH } from "@/lib/paths";
import { viewingAs } from "@/lib/view-as";
import { BalanceMenu } from "./balance";
import { Menu } from "./menu";
import { NavLinks, NotOnHome } from "./nav-links";
import { ViewAsChip, ViewAsPicker } from "./view-as";

/** The bar at the top of every page once an officer is signed in. */
export async function SiteHeader({ officer }: { officer: Officer }) {
  const [waiting] = await getDb().select({ n: count() }).from(replyDrafts)
    .where(and(isNull(replyDrafts.runId), inArray(replyDrafts.status, ["draft", "failed", "unknown"])));
  const role = await viewingAs(officer);
  return (
    <div className="site-header">
      <div className="site-header-row">
        <Link href="/" className="site-name">Operations</Link>
        <NavLinks drafts={waiting?.n ?? 0} />
        <div className="header-end">
          {/* Home has a card for it. */}
          <NotOnHome><Suspense><BalanceMenu /></Suspense></NotOnHome>
          {role && <ViewAsChip role={role} />}
          <Menu className="account" label={`Account: ${officer.name}`} button={officer.name.trim().charAt(0).toUpperCase() || "?"}>
            <div className="muted small">{officer.name}</div>
            {officer.isAdmin && <ViewAsPicker role={role} />}
            {officer.isAdmin && !role && <Link href="/test">Test runs</Link>}
            {officer.isAdmin && !role && <Link href="/drive">Drive sync</Link>}
            <form action={`${BASE_PATH}/auth/signout`} method="post"><button type="submit">Sign out</button></form>
          </Menu>
        </div>
      </div>
    </div>
  );
}
