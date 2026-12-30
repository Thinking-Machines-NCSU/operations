/** The club's public pages. */
const LINKS = [
  { name: "Instagram", href: "https://www.instagram.com/thinkingmachinesncsu/", icon: <path d="M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17.5 6.5h.01" /> },
  { name: "LinkedIn", href: "https://www.linkedin.com/company/146236908", icon: <path d="M5 2h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM7 10.5v6.5M7 7h.01M11.5 17v-6.5M11.5 13.3a2.8 2.8 0 0 1 5.5 0V17" /> },
  { name: "GetInvolved", href: "https://getinvolved.ncsu.edu/organization/thinkingmachines", icon: <path fill="currentColor" stroke="none" d="M20.2 4.8 13.9 8.3 8.5 6.8c-1.2-.2-1.9.2-2.2 1.2L12.6 19c1.1.1 1.9-.5 2.2-1.6l1.4-5.2 6.2-3.5A11 11 0 1 1 20.2 4.8z" /> },
  { name: "GitHub", href: "https://github.com/Thinking-Machines-NCSU", icon: <path d="M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.1-1.3-.3-2.5-1-3.5.3-1.2.3-2.3 0-3.5 0 0-1 0-3 1.5a13 13 0 0 0-8 0C6 2 5 2 5 2c-.3 1.2-.3 2.3 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.4.5-.7 1.1-.8 1.7-.2.6-.2 1.2-.2 1.8v4M9 18c-4.5 2-5-2-7-2" /> },
  { name: "Discord", href: "https://discord.gg/FvW6HhPYps", icon: <path d="M8 5.5C6.5 5.8 5.2 6.3 4 7 2.6 10 2 13 2.2 16.5c1.5 1.2 3 2 4.8 2.5l1.2-2M16 5.5c1.5.3 2.8.8 4 1.5 1.4 3 2 6 1.8 9.5-1.5 1.2-3 2-4.8 2.5l-1.2-2M8 5.5 8.7 7c2.2-.4 4.4-.4 6.6 0l.7-1.5M7 16.5c3.3 1.3 6.7 1.3 10 0M9 12.3h.01M15 12.3h.01" /> },
  { name: "Website", href: "https://www.thinkingmachinesncsu.org/", icon: (
    // The club's logo: a graphics card in flames. The mask leaves a gap around the card, so the two stay apart at this size.
    <>
      <mask id="club-logo-card" maskUnits="userSpaceOnUse" x="0" y="0" width="24" height="24">
        <path d="M0 0h24v24H0z" fill="#fff" stroke="none" />
        <rect x="1.1" y="10.1" width="19.3" height="11.8" rx="3.4" transform="rotate(-12 10.75 16)" fill="#000" stroke="none" />
      </mask>
      <path mask="url(#club-logo-card)" fill="currentColor" stroke="none" d="M6 20C1.5 18.5.2 13 3.6 8.2c.2 1.8 1 2.7 2.3 2.5C5.8 6.5 8.3 2.8 12.3.2c-.4 3 .9 4.6 2.5 6.7.9-.7 1.3-1.7 1.2-3.2 2.2 1.7 3.5 3.7 4 6 .7-.3 1.2-.9 1.5-1.8C24.6 13 23.6 17.8 17 20.6L16 17z" />
      <g transform="rotate(-12 10.75 16)"><rect x="3" y="12" width="15.5" height="8" rx="1.5" /><circle cx="7.5" cy="16" r="1.7" /><circle cx="14" cy="16" r="1.7" /><path d="M3 13.3H1.3M3 18.8v2.9" /></g>
    </>
  ) },
  { name: "Linktree", href: "https://linktr.ee/thinkingmachines", icon: <path d="M12 2v20M4 9h16M6 3.5l12 11M18 3.5l-12 11" /> },
];

export const ClubLinks = () => (
  <footer className="club-links">
    <nav aria-label="Club pages">
      {LINKS.map(({ name, href, icon }) => (
        <a key={name} href={href} target="_blank" rel="noreferrer">
          <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>
          {name}
        </a>
      ))}
    </nav>
  </footer>
);
