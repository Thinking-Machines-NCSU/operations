"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const LINKS = [["/", "Home"], ["/calendar", "Calendar"], ["/meetings", "Meetings"], ["/replies", "Drafts"], ["/memory", "Memory"]] as const;

export function NavLinks({ drafts }: { drafts: number }) {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="main-nav">
      {LINKS.map(([href, name]) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
          {name}
          {href === "/replies" && drafts > 0 && <span className="count" aria-label={`${drafts} waiting`}>{drafts}</span>}
        </Link>
      ))}
    </nav>
  );
}

export const NotOnHome = ({ children }: { children: ReactNode }) => (usePathname() === "/" ? null : children);
