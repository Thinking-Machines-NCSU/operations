import type { NextConfig } from "next";
import { BASE_PATH, PUBLIC_HOSTS } from "./lib/paths";

const config: NextConfig = {
  basePath: BASE_PATH,
  serverExternalPackages: ["postgres"],
  experimental: {
    // Users reach the app through the website's rewrite, so Server Action requests carry its Origin.
    serverActions: { allowedOrigins: PUBLIC_HOSTS },
  },
  async redirects() {
    // Visiting this deployment's own root (e.g. the vercel.app URL) goes to the app.
    return [{ source: "/", destination: BASE_PATH, basePath: false, permanent: false }];
  },
};
export default config;
