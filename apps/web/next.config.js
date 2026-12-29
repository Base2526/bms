// apps/web/next.config.js  (ESM syntax)
import path from 'path';
import { fileURLToPath } from 'url';

/** recreate __dirname in ESM */
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const isProd = process.env.NODE_ENV === "production";

/** @type {import('next').NextConfig} */
const nextConfig = {
  // Do not advertise the framework/version family in every HTTP response.
  poweredByHeader: false,
  // Local Caddy serves the dev app at this hostname; Next must allow its dev assets/HMR.
  allowedDevOrigins: isProd ? undefined : ['jachoei.com'],
  experimental: {
    // appDir: true,
    optimizePackageImports: ['antd'],
    externalDir: true,
    // Writes .map files next to the server chunks so a logged fault names a source line
    // (lib/log/faultEvidence.server.ts). Next serves only .next/static, so they are not public;
    // browser maps stay off below. Opt-in: the compile step was killed at a 6.5 GB limit with maps
    // and peaked near 4.5 GB without them. Without maps a fault keeps its chunk position.
    serverSourceMaps: process.env.NEXT_SERVER_SOURCE_MAPS === "1",
    // Next spawns up to (CPUs - 1) parallel build workers, each its own V8
    // isolate that can grow independently. On a 10-CPU host that's ~9 workers
    // competing for the Docker Desktop VM's memory at once — the aggregate
    // demand can exceed the VM's total RAM even though any single worker's
    // heap looks fine, causing an OOM inside `next build`. Cap concurrency so
    // total memory pressure stays predictable (override via NEXT_BUILD_CPUS
    // for machines with more RAM to spare).
    cpus: Number(process.env.NEXT_BUILD_CPUS) || 2,
  },
  // ✅ Cache header สำหรับ SVG
  async headers() {
    return [
      { source: "/api/:path*", headers: [{ key: "X-Robots-Tag", value: "noindex, nofollow" }] },
      {
        source: "/:path*\\.svg",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
   // ✅ Remove console.* in production (via SWC)
  // - by default removes: console.log/info/debug
  // - keeps: console.error/warn (recommended)
  compiler: isProd
    ? {
        // removeConsole: {
        //   exclude: [ /*"error", "warn"*/ ],
        // },
        removeConsole: true,
      }
    : undefined,
  webpack: (config, { isServer }) => {
    // alias ไปที่แพ็กเกจ core (src) เพื่อ dev-hot-reload
    config.resolve.alias['@core'] = path.resolve(__dirname, '../../packages/graphql-core/src');
    config.resolve.alias['@pos-core'] = path.resolve(__dirname, '../../packages/pos-client-core/src');

    // Shared NodeNext packages keep explicit `.js` specifiers so their compiled output runs in
    // Node ESM. Next consumes those packages from TypeScript source during development/build, so
    // teach webpack to resolve the source extension before looking for a not-yet-built `.js` file.
    config.resolve.extensionAlias = {
      ...(config.resolve.extensionAlias || {}),
      '.js': ['.ts', '.tsx', '.js'],
      '.mjs': ['.mts', '.mjs'],
      '.cjs': ['.cts', '.cjs'],
    };

    return config;
  },
  transpilePackages: [ "antd", "events" ],

  productionBrowserSourceMaps: false,
  env: {
    // Next reads this file again in each build worker. The first reading is passed on through the
    // environment, so the browser and server code of one build carry the same time.
    NEXT_PUBLIC_BUILD_TIME: (process.env.NEXT_PUBLIC_BUILD_TIME ||= new Date().toISOString()),
  },
  
};

export default nextConfig;
