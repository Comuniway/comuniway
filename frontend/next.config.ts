import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  allowedDevOrigins: ['192.168.1.22'],
  reactStrictMode: true,
  env: {
    NEXT_PUBLIC_BUILD_REVISION: /^[0-9a-f]{40}$/.test(
      process.env.GITHUB_SHA ?? '',
    )
      ? process.env.GITHUB_SHA!
      : '',
  },
  output: process.env.NODE_ENV === 'development' ? undefined : 'export',
  trailingSlash: true,
  agentRules: false,
  images: {
    unoptimized: true, // <-- отключает серверную оптимизацию
  },
};

export default nextConfig;
