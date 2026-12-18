function required(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`Missing env var ${name}; see .env.example`);
  return v;
}

// Getters, so a missing var only fails the code path that needs it (and `next build` doesn't need any).
export const env = {
  get databaseUrl() { return required("DATABASE_URL"); },
  get tz() { return process.env.CLUB_TIMEZONE || "America/New_York"; },
};
