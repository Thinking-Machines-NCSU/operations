function required(name: string, value: string | undefined): string {
  if (!value) throw new Error(`Missing env var ${name}; see .env.example`);
  return value;
}

// Getters, so a missing var only fails the code path that needs it (and `next build` doesn't need any).
// NEXT_PUBLIC_* must be read with literal property access so Next can inline them.
export const env = {
  get databaseUrl() { return required("DATABASE_URL", process.env.DATABASE_URL); },
  get supabaseUrl() { return required("NEXT_PUBLIC_SUPABASE_URL", process.env.NEXT_PUBLIC_SUPABASE_URL); },
  get supabaseKey() {
    return required("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY);
  },
  get tz() { return process.env.CLUB_TIMEZONE || "America/New_York"; },
};

/** Only NC State Google accounts can sign in. */
export const ALLOWED_EMAIL_DOMAIN = "ncsu.edu";
