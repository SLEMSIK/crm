import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { db } from '../src/db';
import { users } from '../src/db/schema';
import { ADMIN_EMAIL, ADMIN_PASSWORD, createWorld, html, type World } from './helpers';

let w: World;

beforeAll(async () => {
  w = await createWorld();
});

const cookiesOf = (res: request.Response): string[] => {
  const header = res.headers['set-cookie'] as string[] | string | undefined;
  return header === undefined ? [] : Array.isArray(header) ? header : [header];
};

describe('Вход и cookie', () => {
  it('неверный пароль и неизвестный email — 401 без cookie', async () => {
    const wrong = await request(w.app)
      .post('/api/auth/login')
      .send({ email: ADMIN_EMAIL, password: 'Wrong-pass-2026' });
    expect(wrong.status).toBe(401);
    expect(cookiesOf(wrong)).toHaveLength(0);
    const unknown = await request(w.app)
      .post('/api/auth/login')
      .send({ email: 'nobody@test.local', password: ADMIN_PASSWORD });
    expect(unknown.status).toBe(401);
    // Сообщение не раскрывает, существует ли учётная запись.
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
  });

  it('cookie сессии: HttpOnly и SameSite', async () => {
    const res = await request(w.app)
      .post('/api/auth/login')
      .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
    expect(res.status).toBe(200);
    const cookies = cookiesOf(res);
    expect(cookies.length).toBeGreaterThan(0);
    for (const cookie of cookies) {
      expect(cookie).toMatch(/HttpOnly/i);
      expect(cookie).toMatch(/SameSite=(Lax|Strict)/i);
    }
  });

  it('ответ не содержит пароль и его хеш', async () => {
    const me = await w.admin.agent.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(JSON.stringify(me.body)).not.toMatch(/passwordHash|\$2[aby]\$/i);
    const users = await w.admin.agent.get('/api/users');
    expect(JSON.stringify(users.body)).not.toMatch(/passwordHash|\$2[aby]\$/i);
  });

  it('пароли хранятся как хеши bcrypt', () => {
    const rows = db.select({ hash: users.passwordHash }).from(users).all();
    expect(rows.length).toBeGreaterThan(1);
    for (const row of rows) expect(row.hash).toMatch(/^\$2[aby]\$\d{2}\$/);
  });

  it('поддельная cookie не даёт доступа', async () => {
    const res = await request(w.app)
      .get('/api/tasks')
      .set('Cookie', ['access_token=abc.def.ghi; refresh_token=fake']);
    expect(res.status).toBe(401);
  });

  it('заголовки безопасности выставлены', async () => {
    const res = await request(w.app).get('/api/health');
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
    expect(res.headers['content-security-policy']).toBeDefined();
  });
});

describe('Санитизация HTML', () => {
  const dirty =
    '<p>Текст</p><script>alert(1)</script><img src="x" onerror="alert(1)">' +
    '<a href="javascript:alert(1)">ссылка</a><iframe src="https://evil.example"></iframe>';
  const expectClean = (value: unknown) => {
    const text = JSON.stringify(value);
    expect(text).toContain('Текст');
    expect(text).not.toMatch(/<script|onerror|javascript:|<iframe/i);
  };

  it('описание задачи очищается на сервере', async () => {
    const created = await w.e1.agent
      .post('/api/tasks')
      .send({ title: 'Задача с разметкой', description: html(dirty) });
    expect(created.status).toBe(201);
    const card = await w.e1.agent.get(`/api/tasks/${created.body.id as string}`);
    expectClean(card.body.description);
  });

  it('комментарий к задаче очищается на сервере', async () => {
    const created = await w.e1.agent.post('/api/tasks').send({ title: 'Задача для комментария' });
    const id = created.body.id as string;
    const comment = await w.e1.agent.post(`/api/tasks/${id}/comments`).send({ body: html(dirty) });
    expect(comment.status).toBe(201);
    const list = await w.e1.agent.get(`/api/tasks/${id}/comments`);
    expectClean(list.body);
  });

  it('операторы запросов в параметрах не обходят фильтры', async () => {
    const res = await w.e3.agent.get('/api/tasks?assigneeId[$ne]=1&statusGroup=all');
    expect([200, 400]).toContain(res.status);
    if (res.status === 200) expect(res.body.items).toHaveLength(0);
    const login = await request(w.app)
      .post('/api/auth/login')
      .send({ email: { $ne: null }, password: { $ne: null } });
    expect(login.status).toBe(400);
  });

  it('кавычки и SQL в поиске не ломают запрос и не раскрывают чужое', async () => {
    await w.mgr.agent.post('/api/tasks').send({ title: 'Секрет отдела А' });
    const res = await w.e3.agent
      .get('/api/tasks')
      .query({ search: "' OR 1=1 --", statusGroup: 'all' });
    expect(res.status).toBe(200);
    expect(res.body.items).toHaveLength(0);
  });
});
