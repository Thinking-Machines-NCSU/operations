import { defineConfig } from "drizzle-kit";

// `npm run db:migrate` from the repo root loads ../../.env.local (DATABASE_URL_DIRECT or DATABASE_URL).
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/schema.ts",
  out: "./drizzle",
  dbCredentials: { url: process.env.DATABASE_URL_DIRECT ?? process.env.DATABASE_URL ?? "" },
});
