import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "Operations · Thinking Machines",
  description: "Club tasks for Thinking Machines officers at NC State.",
  // Officer-only tool on the public club domain: keep it out of search results.
  robots: { index: false, follow: false },
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
