import path from "node:path";
import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";
// React needs eval in development only (error-stack reconstruction).
const devEval = isDev ? " 'unsafe-eval'" : "";

/**
 * Security headers carried over from the main project's next.config.ts. The
 * FYP-I prototype calls no third-party origin from the browser (fonts are
 * bundled, there is no external auth widget), so every source is 'self'.
 */
const csp = [
  "default-src 'self'",
  `script-src 'self' 'unsafe-inline'${devEval}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' blob: data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // This folder is a self-contained app inside the LayerNet repository. Pinning the root makes
  // Turbopack and build tracing use only this folder, never the parent project (files outside
  // the root are not resolved), even though the parent has its own package-lock.json.
  turbopack: { root: path.join(__dirname) },
  outputFileTracingRoot: path.join(__dirname),
  // The dev/start scripts bind 127.0.0.1; allow it for dev-only assets and HMR.
  allowedDevOrigins: ["127.0.0.1"],
  // PGlite (embedded Postgres) ships WASM and data files that must be loaded with Node's own require.
  serverExternalPackages: ["@electric-sql/pglite"],
  poweredByHeader: false,
  headers: async () => [
    {
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
        { key: "Content-Security-Policy", value: csp },
      ],
    },
  ],
};

export default nextConfig;
