import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Who the API takes for the caller, depending on `TRUST_PROXY`. supertest
 * connects from loopback – the reverse proxy on the same host. Every proxy on the
 * way appends the address it got the request from, so the header reads from the
 * caller (left) to the hop next to the API (right).
 */
async function callerOf(trustProxy: string | undefined, forwardedFor: string): Promise<string> {
  vi.resetModules();
  vi.stubEnv('TRUST_PROXY', trustProxy as string);

  const { env } = await import('../src/config/env.js');
  const { default: express } = await import('express');
  const app = express();
  app.set('trust proxy', env.TRUST_PROXY);
  app.get('/ip', (req, res) => {
    res.json({ ip: req.ip });
  });

  const response = await request(app).get('/ip').set('X-Forwarded-For', forwardedFor);
  return (response.body as { ip: string }).ip;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe('the caller behind the proxies of TRUST_PROXY', () => {
  it('is the peer itself by default – the header is not believed', async () => {
    expect(await callerOf(undefined, '203.0.113.7')).toMatch(/127\.0\.0\.1|::1/);
  });

  it('is the address the named proxies report', async () => {
    expect(await callerOf('loopback, 192.168.1.20', '203.0.113.7, 192.168.1.20')).toBe(
      '203.0.113.7',
    );
    expect(await callerOf('loopback, 2001:db8:1::/48', '203.0.113.7, 2001:db8:1::5')).toBe(
      '203.0.113.7',
    );
  });

  it('cannot be chosen by the caller', async () => {
    expect(
      await callerOf('loopback, 192.168.1.20', '198.51.100.99, 203.0.113.7, 192.168.1.20'),
    ).toBe('203.0.113.7');
  });

  it('is the last hop when that hop was not named – also one of Cloudflare', async () => {
    expect(await callerOf('loopback', '203.0.113.7, 173.245.48.10')).toBe('173.245.48.10');
  });
});
