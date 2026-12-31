"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";

const LINKS = [["/", "Home"], ["/calendar", "Calendar"], ["/meetings", "Meetings"], ["/memory", "Memory"]] as const;

export function NavLinks() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="main-nav">
      {LINKS.map(([href, name]) => (
        <Link key={href} href={href} aria-current={path === href ? "page" : undefined}>
          {name}
        </Link>
      ))}
    </nav>
  );
}

export const NotOnHome = ({ children }: { children: ReactNode }) => (usePathname() === "/" ? null : children);
