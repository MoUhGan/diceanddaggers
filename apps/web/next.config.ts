import type { NextConfig } from 'next';

// Baseline browser hardening for every page (T0.20). A full Content-Security-Policy
// is added once auth, PixiJS and LiveKit fix the real script/connect sources.
const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // Camera/microphone stay available to our own origin for Phase 4 voice/video.
  { key: 'Permissions-Policy', value: 'camera=(self), microphone=(self), geolocation=()' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Workspace packages ship TypeScript source.
  transpilePackages: ['@vtt/shared', '@vtt/db', '@vtt/game-engine', '@vtt/map-renderer'],
  async headers() {
    return [{ source: '/:path*', headers: securityHeaders }];
  },
};

export default nextConfig;
