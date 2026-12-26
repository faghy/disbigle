import { describe, expect, it } from 'vitest';
import { Client, useTestApp } from './helpers.ts';

const app = useTestApp({}, { rateLimit: true });

describe('sign-in rate limit', () => {
  it('lets an address try five times in five minutes, whatever the account', async () => {
    const attempt = (n: number) =>
      new Client(app).post('/api/v1/auth/login', {
        login: `nobody${n}`,
        password: 'not the right one',
      });
    for (let n = 0; n < 5; n++) expect((await attempt(n)).statusCode).toBe(401);
    const refused = await attempt(5);
    expect(refused.statusCode).toBe(429);
    expect(refused.json().error).toBe('rate_limited');
  });
});
