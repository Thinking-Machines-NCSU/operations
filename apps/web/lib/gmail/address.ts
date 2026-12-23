// Pure helpers for email addresses.

export type Person = { name: string; address: string };

const ADDRESS = /^[^\s<>()[\],;:\\"@]+@[^\s<>()[\],;:\\"@]+$/;

/** Reads a From, To or Cc line, like `"Doe, Jane" <jane@example.com>, sam@example.com`. Skips what isn't an address. */
export function people(header: string): Person[] {
  // Split on commas that aren't inside quotes or angle brackets.
  const parts = header.match(/(?:"(?:\\.|[^"\\])*"|<[^>]*>|[^,])+/g) ?? [];
  const found = parts.flatMap((part): Person[] => {
    // The address is the last <...>; anything before it is only a name, even if it looks like an address.
    const angled = /^(.*)<([^<>]*)>\s*$/.exec(part.trim());
    const address = (angled ? angled[2]! : part).trim().toLowerCase();
    if (!ADDRESS.test(address)) return [];
    return [{ name: (angled?.[1] ?? "").replace(/\\(.)/g, "$1").replace(/"/g, "").replace(/\s+/g, " ").trim(), address }];
  });
  return found.filter((p, i) => found.findIndex((q) => q.address === p.address) === i);
}

/** Addresses nobody reads. */
export const isNoReply = (address: string) =>
  /^(.*[._-])?(no-?_?reply|do-?_?not-?_?reply|mailer-daemon|postmaster|bounces?|notifications?)([._+-].*)?@/.test(address);
