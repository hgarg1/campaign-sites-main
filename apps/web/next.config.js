/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@campaignsites/site-spec", "@campaignsites/site-components", "@campaignsites/database", "@campaignsites/provisioning-core"],
  images: {
    domains: ['localhost'],
  },
  experimental: {
    instrumentationHook: true,
  },
};

module.exports = nextConfig;
