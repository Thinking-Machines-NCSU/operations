/** The club's public pages, as listed on its GetInvolved page and Linktree. */
const LINKS = [
  { name: "Instagram", href: "https://www.instagram.com/thinkingmachinesncsu/", icon: "M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5zM8 12a4 4 0 1 0 8 0 4 4 0 1 0-8 0M17.5 6.5h.01" },
  { name: "LinkedIn", href: "https://www.linkedin.com/company/thinking-machines-ncsu", icon: "M5 2h14a3 3 0 0 1 3 3v14a3 3 0 0 1-3 3H5a3 3 0 0 1-3-3V5a3 3 0 0 1 3-3zM7 10.5v6.5M7 7h.01M11.5 17v-6.5M11.5 13.3a2.8 2.8 0 0 1 5.5 0V17" },
  { name: "GetInvolved", href: "https://getinvolved.ncsu.edu/organization/thinkingmachines", icon: "M5.5 8a3.5 3.5 0 1 0 7 0 3.5 3.5 0 1 0-7 0M2.5 20c0-3.3 2.7-5.5 6.5-5.5 1.5 0 2.8.3 3.9 1M18.5 13.5v7M15 17h7" },
  { name: "GitHub", href: "https://github.com/Thinking-Machines-NCSU", icon: "M15 22v-4a4.8 4.8 0 0 0-1-3.5c3 0 6-2 6-5.5.1-1.3-.3-2.5-1-3.5.3-1.2.3-2.3 0-3.5 0 0-1 0-3 1.5a13 13 0 0 0-8 0C6 2 5 2 5 2c-.3 1.2-.3 2.3 0 3.5A5.4 5.4 0 0 0 4 9c0 3.5 3 5.5 6 5.5-.4.5-.7 1.1-.8 1.7-.2.6-.2 1.2-.2 1.8v4M9 18c-4.5 2-5-2-7-2" },
  { name: "Discord", href: "https://discord.gg/FvW6HhPYps", icon: "M8 5.5C6.5 5.8 5.2 6.3 4 7 2.6 10 2 13 2.2 16.5c1.5 1.2 3 2 4.8 2.5l1.2-2M16 5.5c1.5.3 2.8.8 4 1.5 1.4 3 2 6 1.8 9.5-1.5 1.2-3 2-4.8 2.5l-1.2-2M8 5.5 8.7 7c2.2-.4 4.4-.4 6.6 0l.7-1.5M7 16.5c3.3 1.3 6.7 1.3 10 0M9 12.3h.01M15 12.3h.01" },
  { name: "Website", href: "https://www.thinkingmachinesncsu.org/", icon: "M2 12a10 10 0 1 0 20 0 10 10 0 1 0-20 0M2 12h20M12 2c5 5.5 5 14.5 0 20M12 2c-5 5.5-5 14.5 0 20" },
  { name: "Linktree", href: "https://linktr.ee/thinkingmachines", icon: "M12 2v20M4 9h16M6 3.5l12 11M18 3.5l-12 11" },
];

export const ClubLinks = () => (
  <section>
    <h2>Club pages</h2>
    <ul className="club-links">
      {LINKS.map(({ name, href, icon }) => (
        <li key={name}>
          <a href={href} target="_blank" rel="noreferrer">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={icon} /></svg>
            {name}
          </a>
        </li>
      ))}
    </ul>
  </section>
);
