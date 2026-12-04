/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Workspace packages ship TypeScript source.
  transpilePackages: ["@campaignsites/site-spec", "@campaignsites/site-components"],
  images: {
    domains: ['localhost'],
  },
  experimental: {
    instrumentationHook: true,
  },
};

module.exports = nextConfig;
