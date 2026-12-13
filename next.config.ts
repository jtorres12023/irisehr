import {
  assertE2EEnvironment,
  assertDemoEnvironment,
  DEMO_ORIGIN,
} from "./src/lib/demo/environment";
import type { NextConfig } from "next";
if (process.env.IRIS_RUN_CONTEXT === "e2e") assertE2EEnvironment(process.env);
if (process.env.IRIS_RUN_CONTEXT === "demo") assertDemoEnvironment(process.env);
const config: NextConfig = {
  ...(process.env.IRIS_RUN_CONTEXT === "e2e"
    ? { distDir: ".next-e2e" }
    : process.env.IRIS_RUN_CONTEXT === "demo"
      ? { distDir: ".next-demo" }
      : {}),
  devIndicators: { position: "bottom-right" },
  turbopack: { root: process.cwd() },
  logging: { serverFunctions: false, incomingRequests: false, browserToTerminal: false },
  poweredByHeader: false,
  async redirects() {
    return process.env.IRIS_RUN_CONTEXT === "demo"
      ? [
          {
            source: "/login",
            has: [{ type: "host", value: "127\\.0\\.0\\.1" }],
            destination: `${DEMO_ORIGIN}/login`,
            permanent: false,
          },
        ]
      : [];
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Content-Security-Policy",
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self'; connect-src 'self' ws://127.0.0.1:*; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
          },
        ],
      },
    ];
  },
};
export default config;
