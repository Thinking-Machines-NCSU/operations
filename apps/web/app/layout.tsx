import type { Metadata } from "next";
import { Figtree, Space_Grotesk } from "next/font/google";
import { Chat } from "@/components/chat";
import { SiteHeader } from "@/components/site-header";
import { ToastProvider } from "@/components/toast";
import { getOfficer } from "@/lib/auth";
import "./globals.css";

const body = Figtree({ subsets: ["latin"], variable: "--font-body" });
const heading = Space_Grotesk({ subsets: ["latin"], variable: "--font-heading" });

export const metadata: Metadata = {
  title: "Operations · Thinking Machines",
  description: "Club tasks for Thinking Machines officers at NC State.",
  // Officer-only tool on the public club domain: keep it out of search results.
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  // Only decides whether to show the bar. Each page still calls requireOfficer() itself.
  const officer = await getOfficer();
  return (
    <html lang="en" className={`${body.variable} ${heading.variable}`}>
      <body>
        <ToastProvider>
          {officer && <SiteHeader officer={officer} />}
          {children}
          {officer && <Chat officerId={officer.id} />}
        </ToastProvider>
      </body>
    </html>
  );
}
