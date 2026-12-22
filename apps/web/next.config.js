// PW-203: Vercel Workflow (ADR 0002). It generates the routes under src/app/.well-known/workflow.
const { withWorkflow } = require('workflow/next');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@campaignsites/api-types", "@campaignsites/design-tokens", "@campaignsites/site-spec", "@campaignsites/site-components", "@campaignsites/database", "@campaignsites/provisioning-core", "@campaignsites/ai-pipeline"],
  images: {
    domains: ['localhost'],
    // SEO-30: blog cover hosts; keep in step with src/lib/cover-images.ts.
    remotePatterns: [
      { protocol: 'https', hostname: 'images.unsplash.com' },
      { protocol: 'https', hostname: 'picsum.photos' },
    ],
  },
  experimental: {
    instrumentationHook: true,
    // PW-208: release verification runs axe-core in jsdom; both load files at runtime and must not be bundled.
    serverComponentsExternalPackages: ['jsdom', 'axe-core', '@vercel/functions'],
  },
};

module.exports = withWorkflow(nextConfig);
