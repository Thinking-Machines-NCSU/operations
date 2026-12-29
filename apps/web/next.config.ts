import { existsSync } from "node:fs";
import path from "node:path";
import type { NextConfig } from "next";
import { BASE_PATH, PUBLIC_HOSTS } from "./lib/paths";

// Local dev: Next only reads env files from apps/web, but ours is at the repo root. Values already set win.
const rootEnv = path.join(process.cwd(), "../../.env.local");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const config: NextConfig = {
  basePath: BASE_PATH,
  serverExternalPackages: ["postgres"],
  experimental: {
    // Going back to a page seen in the last 30 seconds shows it at once. An officer's own changes clear this.
    staleTimes: { dynamic: 30 },
    // Users reach the app through the website's rewrite, so Server Action requests carry its Origin.
    serverActions: { allowedOrigins: PUBLIC_HOSTS },
  },
  async headers() {
    // Nobody can put the page that connects an agent inside their own site.
    return [{ source: "/oauth/consent", headers: [{ key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "Referrer-Policy", value: "no-referrer" }] }];
  },
  async redirects() {
    // Visiting this deployment's own root (e.g. the vercel.app URL) goes to the app.
    return [{ source: "/", destination: BASE_PATH, basePath: false, permanent: false }];
  },
};
export default config;
