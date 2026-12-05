// PW-203: Vercel Workflow (ADR 0002). It generates the routes under src/app/.well-known/workflow.
const { withWorkflow } = require('workflow/next');

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@campaignsites/site-spec", "@campaignsites/site-components", "@campaignsites/database", "@campaignsites/provisioning-core", "@campaignsites/ai-pipeline"],
  images: {
    domains: ['localhost'],
  },
  experimental: {
    instrumentationHook: true,
  },
};

module.exports = withWorkflow(nextConfig);
