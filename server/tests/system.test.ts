import { beforeAll, describe, expect, it } from 'vitest';
import { createWorld, type Actor, type World } from './helpers';

let w: World;

beforeAll(async () => {
  w = await createWorld();
});

const nonAdmins = (): [string, Actor][] => [
  ['руководитель', w.mgr],
  ['сотрудник', w.e1],
  ['склад', w.wh],
];

describe('Журнал действий — только администратор', () => {
  it('администратор читает и выгружает журнал', async () => {
    const list = await w.admin.agent.get('/api/audit');
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBeGreaterThan(0);
    const exported = await w.admin.agent.get('/api/audit/export');
    expect(exported.status).toBe(200);
    expect(exported.headers['content-disposition']).toMatch(/\.xlsx/);
  });

  it('остальные роли получают 403', async () => {
    for (const [, actor] of nonAdmins()) {
      expect((await actor.agent.get('/api/audit')).status).toBe(403);
      expect((await actor.agent.get('/api/audit/export')).status).toBe(403);
    }
  });

  it('без входа — 401', async () => {
    expect((await w.anonymous.get('/api/audit')).status).toBe(401);
  });

  it('журнал нельзя изменить через API', async () => {
    expect([404, 405]).toContain((await w.admin.agent.post('/api/audit').send({})).status);
    expect([404, 405]).toContain((await w.admin.agent.delete('/api/audit').send()).status);
  });
});

describe('Настройки — управление только у администратора', () => {
  it('администратор читает и меняет настройки', async () => {
    const full = await w.admin.agent.get('/api/settings/full');
    expect(full.status).toBe(200);
    const saved = await w.admin.agent.patch('/api/settings/general').send(full.body.general);
    expect(saved.status).toBe(200);
    expect((await w.admin.agent.get('/api/settings/storage')).status).toBe(200);
  });

  it('остальные роли получают 403 на чтение полных настроек и запись', async () => {
    const full = await w.admin.agent.get('/api/settings/full');
    for (const [, actor] of nonAdmins()) {
      expect((await actor.agent.get('/api/settings/full')).status).toBe(403);
      expect((await actor.agent.get('/api/settings/storage')).status).toBe(403);
      for (const section of ['general', 'tasks', 'payments', 'files', 'audit']) {
        const res = await actor.agent
          .patch(`/api/settings/${section}`)
          .send(full.body[section] as object);
        expect(res.status).toBe(403);
      }
    }
  });

  it('настройки интерфейса доступны любому вошедшему, публичные — без входа', async () => {
    expect((await w.e1.agent.get('/api/settings')).status).toBe(200);
    expect((await w.anonymous.get('/api/settings')).status).toBe(401);
    expect((await w.anonymous.get('/api/public/settings')).status).toBe(200);
    expect((await w.anonymous.get('/api/settings/full')).status).toBe(401);
  });
});

describe('Управление пользователями, приглашениями и отделами', () => {
  it('список пользователей и приглашения — только администратор', async () => {
    expect((await w.admin.agent.get('/api/users')).status).toBe(200);
    for (const [, actor] of nonAdmins()) {
      expect((await actor.agent.get('/api/users')).status).toBe(403);
      const invite = await actor.agent
        .post('/api/invites')
        .send({ role: 'admin', departmentId: w.depA });
      expect(invite.status).toBe(403);
    }
  });

  it('не администратор не создаёт отделы и не повышает себе роль', async () => {
    for (const [, actor] of nonAdmins()) {
      expect((await actor.agent.post('/api/departments').send({ name: 'Свой отдел' })).status).toBe(
        403,
      );
      expect(
        (await actor.agent.patch(`/api/users/${actor.id}`).send({ role: 'admin' })).status,
      ).toBe(403);
      await actor.agent.patch('/api/profile').send({ role: 'admin' });
      const me = await actor.agent.get('/api/auth/me');
      expect(JSON.stringify(me.body)).not.toContain('"role":"admin"');
    }
  });
});

describe('Аналитика — область видимости по ролям', () => {
  const analytics = (actor: Actor, query: Record<string, string> = {}) =>
    actor.agent.get('/api/analytics').query(query);

  it('сотрудник видит только личную статистику', async () => {
    const own = await analytics(w.e1);
    expect(own.status).toBe(200);
    expect(own.body.scope.user.id).toBe(w.e1.id);
    expect(own.body.scope.canPickUser).toBe(false);
    expect(own.body.scope.canPickDepartment).toBe(false);
    expect((await analytics(w.e1, { userId: w.e2.id })).status).toBe(403);
    expect((await analytics(w.e1, { departmentId: w.depA })).status).toBe(403);
    expect((await w.e1.agent.get('/api/analytics/export').query({ userId: w.e2.id })).status).toBe(
      403,
    );
    expect((await w.e1.agent.get('/api/analytics/export')).status).toBe(200);
  });

  it('склад ограничен так же, как сотрудник', async () => {
    expect((await analytics(w.wh)).body.scope.user.id).toBe(w.wh.id);
    expect((await analytics(w.wh, { userId: w.e1.id })).status).toBe(403);
  });

  it('руководитель видит только свой отдел', async () => {
    const own = await analytics(w.mgr);
    expect(own.status).toBe(200);
    expect(own.body.scope.departmentId).toBe(w.depA);
    expect(own.body.scope.canPickUser).toBe(true);
    expect(own.body.scope.canPickDepartment).toBe(false);
    expect((await analytics(w.mgr, { userId: w.e1.id })).body.scope.user.id).toBe(w.e1.id);
    expect((await analytics(w.mgr, { departmentId: w.depB })).status).toBe(403);
    expect((await analytics(w.mgr, { userId: w.e3.id })).status).toBe(403);
    expect(
      (await w.mgr.agent.get('/api/analytics/export').query({ departmentId: w.depB })).status,
    ).toBe(403);
  });

  it('администратор видит любой отдел и сотрудника', async () => {
    const res = await analytics(w.admin, { departmentId: w.depB, userId: w.e3.id });
    expect(res.status).toBe(200);
    expect(res.body.scope.canPickDepartment).toBe(true);
    const unknown = await analytics(w.admin, {
      departmentId: '00000000-0000-4000-8000-000000000000',
    });
    expect(unknown.status).toBe(404);
  });

  it('без входа — 401', async () => {
    expect((await w.anonymous.get('/api/analytics')).status).toBe(401);
    expect((await w.anonymous.get('/api/dashboard')).status).toBe(401);
  });
});

describe('Дашборд — только свои данные', () => {
  let taskId: string;

  beforeAll(async () => {
    const deadline = new Date(Date.now() - 86_400_000).toISOString();
    const created = await w.mgr.agent
      .post('/api/tasks')
      .send({ title: 'Просроченная задача e1', assigneeIds: [w.e1.id], deadline });
    expect(created.status).toBe(201);
    taskId = created.body.id as string;
  });

  const overdueIds = async (actor: Actor): Promise<string[]> => {
    const res = await actor.agent.get('/api/dashboard');
    expect(res.status).toBe(200);
    return (res.body.overdue.items as { id: string }[]).map((item) => item.id);
  };

  it('исполнитель видит свою просроченную задачу', async () => {
    expect(await overdueIds(w.e1)).toContain(taskId);
  });

  it('остальные её в своём дашборде не видят', async () => {
    for (const actor of [w.e2, w.e3, w.mgrB, w.mgr, w.admin, w.wh]) {
      expect(await overdueIds(actor)).not.toContain(taskId);
    }
  });

  it('счётчик просроченных сходится со списком задач', async () => {
    const dashboard = await w.e1.agent.get('/api/dashboard');
    const list = await w.e1.agent.get('/api/tasks').query({ role: 'doing', overdue: 'true' });
    expect(list.body.total).toBe(dashboard.body.overdue.total);
  });
});
