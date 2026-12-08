import request from 'supertest';
import { beforeAll, describe, expect, it } from 'vitest';
import { USER_PASSWORD, createWorld, type World } from './helpers';

let w: World;
/** Задача, поставленная сотрудником e1 до удаления: история должна сохраниться. */
let taskId: string;

/** Порядок создания пользователей в createWorld: e1 — третий. */
const E1_EMAIL = 'user3@test.local';

beforeAll(async () => {
  w = await createWorld();
  const task = await w.e1.agent
    .post('/api/tasks')
    .send({ title: 'Задача удаляемого сотрудника', assigneeIds: [w.e2.id] });
  expect(task.status).toBe(201);
  taskId = task.body.id as string;
});

describe('Удаление пользователя', () => {
  it('удалять может только администратор', async () => {
    for (const actor of [w.mgr, w.e2, w.wh]) {
      expect((await actor.agent.delete(`/api/users/${w.e1.id}`)).status).toBe(403);
    }
    expect((await w.anonymous.delete(`/api/users/${w.e1.id}`)).status).toBe(401);
  });

  it('нельзя удалить самого себя', async () => {
    expect((await w.admin.agent.delete(`/api/users/${w.admin.id}`)).status).toBe(400);
  });

  it('администратор удаляет сотрудника: вход и сессия перестают работать', async () => {
    expect((await w.e1.agent.get('/api/auth/me')).status).toBe(200);
    expect((await w.admin.agent.delete(`/api/users/${w.e1.id}`)).status).toBe(204);

    expect((await w.e1.agent.get('/api/auth/me')).status).toBe(401);
    const login = await request(w.app)
      .post('/api/auth/login')
      .send({ email: E1_EMAIL, password: USER_PASSWORD });
    expect(login.status).toBe(401);
  });

  it('удалённого нет в списках пользователей и сотрудников', async () => {
    const usersList = await w.admin.agent.get('/api/users?limit=100');
    const employees = await w.admin.agent.get('/api/employees?limit=100');
    expect(JSON.stringify(usersList.body)).not.toContain(w.e1.id);
    expect(JSON.stringify(employees.body)).not.toContain(w.e1.id);
    expect((await w.admin.agent.get(`/api/employees/${w.e1.id}`)).status).toBe(404);
  });

  it('с удалённым больше нельзя работать: правка, блокировка и повторное удаление — 404', async () => {
    expect(
      (await w.admin.agent.patch(`/api/users/${w.e1.id}`).send({ position: 'Новая' })).status,
    ).toBe(404);
    expect((await w.admin.agent.post(`/api/users/${w.e1.id}/block`)).status).toBe(404);
    expect((await w.admin.agent.delete(`/api/users/${w.e1.id}`)).status).toBe(404);
  });

  it('его нельзя назначить исполнителем новой задачи', async () => {
    const task = await w.admin.agent
      .post('/api/tasks')
      .send({ title: 'Задача для удалённого', assigneeIds: [w.e1.id] });
    expect(task.status).toBeGreaterThanOrEqual(400);
    expect(task.status).toBeLessThan(500);
  });

  it('задачи удалённого сохраняются вместе с его именем', async () => {
    const task = await w.admin.agent.get(`/api/tasks/${taskId}`);
    expect(task.status).toBe(200);
    expect(task.body.creator.id).toBe(w.e1.id);
    expect(task.body.creator.lastName).toBe('Первый');
  });

  it('email освобождается: по нему можно зарегистрироваться заново', async () => {
    const invite = await w.admin.agent
      .post('/api/invites')
      .send({ role: 'employee', departmentId: w.depA });
    const registered = await request(w.app)
      .post('/api/invites/register')
      .send({
        token: invite.body.token as string,
        email: E1_EMAIL,
        password: USER_PASSWORD,
      });
    expect(registered.status).toBeLessThan(300);
    expect(registered.body.user.id).not.toBe(w.e1.id);
  });

  it('удаление попадает в журнал действий', async () => {
    const log = await w.admin.agent.get('/api/audit?action=delete&entityType=user');
    expect(log.status).toBe(200);
    expect(JSON.stringify(log.body)).toContain(E1_EMAIL);
  });

  it('руководитель отдела после удаления снимается с отдела', async () => {
    expect((await w.admin.agent.delete(`/api/users/${w.mgrB.id}`)).status).toBe(204);
    const departments = await w.admin.agent.get('/api/departments');
    expect(JSON.stringify(departments.body)).not.toContain(w.mgrB.id);
  });
});
