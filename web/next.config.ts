import type { NextConfig } from "next";

if (process.env.VERCEL_ENV === 'production' && !process.env.NEXT_PUBLIC_API_URL) {
  throw new Error('NEXT_PUBLIC_API_URL is not set: add it in Vercel (Settings > Environment Variables, Production) as the engine\'s https:// address, for example https://engine.example.com');
}

const nextConfig: NextConfig = {
  distDir: process.env.NEXT_DIST_DIR || '.next',
  poweredByHeader: false,
  async headers() {
    return [{
      source: '/:path*',
      headers: [
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
        { key: 'Content-Security-Policy', value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'" },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
      ],
    }, ...['/logos/:path*', '/example-hands.json'].map(source => ({
      source,
      headers: [{ key: 'Cache-Control', value: 'public, max-age=86400, must-revalidate' }],
    }))];
  },
  async redirects() {
    return [
      { source: '/:path(.*)', has: [{ type: 'host', value: 'nollmit.vercel.app' }], destination: 'https://no-llmit.com/:path(.*)', permanent: true },
      { source: '/about', destination: '/', permanent: false },
      { source: '/about/:path*', destination: '/', permanent: false },
      { source: '/stats', destination: '/', permanent: false },
      { source: '/stats/:path*', destination: '/', permanent: false },
    ];
  },
};

export default nextConfig;
