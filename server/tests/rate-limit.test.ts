import request from 'supertest';
import { describe, expect, it } from 'vitest';
import { ADMIN_EMAIL, createWorld } from './helpers';

describe('Ограничение попыток входа', () => {
  it('после серии неудачных попыток вход блокируется (429)', async () => {
    const { app } = await createWorld();
    const attempt = () =>
      request(app)
        .post('/api/auth/login')
        .send({ email: ADMIN_EMAIL, password: 'Wrong-pass-0000' });

    let blocked = false;
    for (let index = 0; index < 40 && !blocked; index += 1) {
      const res = await attempt();
      expect([401, 429]).toContain(res.status);
      blocked = res.status === 429;
    }
    expect(blocked).toBe(true);
    const after = await attempt();
    expect(after.status).toBe(429);
    expect(after.body.error.code).toBe('too_many_requests');
  });
});
