import { describe, expect, it } from 'vitest';
import config from '../../next.config';

describe('the security headers', () => {
  it('send every page nosniff, no framing, a referrer policy, a CSP and a permissions policy', async () => {
    const rules = (await config.headers?.()) ?? [];
    const all = rules.find(r => r.source === '/:path*');
    const got = Object.fromEntries((all?.headers ?? []).map(h => [h.key, h.value]));
    expect(got).toEqual({
      'X-Content-Type-Options': 'nosniff',
      'X-Frame-Options': 'DENY',
      'Referrer-Policy': 'strict-origin-when-cross-origin',
      'Content-Security-Policy': "frame-ancestors 'none'; object-src 'none'; base-uri 'self'; form-action 'self'",
      'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=()',
    });
    expect(config.poweredByHeader).toBe(false);
  });
});
