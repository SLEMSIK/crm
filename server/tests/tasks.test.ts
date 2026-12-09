import { beforeAll, describe, expect, it } from 'vitest';
import { DENIED, createWorld, type Actor, type World } from './helpers';

let w: World;
/** Задача руководителя отдела А, исполнитель — e1. */
let taskId: string;
/** Задача сотрудника e1 для e2: руководитель отдела её видит, но не участвует. */
let peerTaskId: string;

const setStatus = (actor: Actor, id: string, status: string, comment?: string) =>
  actor.agent.post(`/api/tasks/${id}/status`).send({ status, comment });

const listIds = async (actor: Actor): Promise<string[]> => {
  const res = await actor.agent.get('/api/tasks?statusGroup=all&limit=100');
  expect(res.status).toBe(200);
  return (res.body.items as { id: string }[]).map((item) => item.id);
};

beforeAll(async () => {
  w = await createWorld();
  const created = await w.mgr.agent
    .post('/api/tasks')
    .send({ title: 'Задача отдела А', assigneeIds: [w.e1.id] });
  expect(created.status).toBe(201);
  taskId = created.body.id as string;

  const peer = await w.e1.agent
    .post('/api/tasks')
    .send({ title: 'Задача коллеге', assigneeIds: [w.e2.id] });
  expect(peer.status).toBe(201);
  peerTaskId = peer.body.id as string;
});

describe('Задачи: видимость', () => {
  it.each([
    ['администратор', () => w.admin, true],
    ['постановщик-руководитель', () => w.mgr, true],
    ['исполнитель', () => w.e1, true],
    ['коллега по отделу, не участник', () => w.e2, false],
    ['склад, не участник', () => w.wh, false],
    ['руководитель чужого отдела', () => w.mgrB, false],
    ['сотрудник чужого отдела', () => w.e3, false],
  ] as const)('%s: карточка и список', async (_name, actor, visible) => {
    const card = await actor().agent.get(`/api/tasks/${taskId}`);
    const ids = await listIds(actor());
    if (visible) {
      expect(card.status).toBe(200);
      expect(ids).toContain(taskId);
    } else {
      expect(DENIED).toContain(card.status);
      expect(ids).not.toContain(taskId);
    }
  });

  it('руководитель видит задачи своего отдела, даже если не участник', async () => {
    expect((await w.mgr.agent.get(`/api/tasks/${peerTaskId}`)).status).toBe(200);
    expect(await listIds(w.mgr)).toContain(peerTaskId);
  });

  it('без входа — 401', async () => {
    expect((await w.anonymous.get('/api/tasks')).status).toBe(401);
    expect((await w.anonymous.get(`/api/tasks/${taskId}`)).status).toBe(401);
  });

  it('посторонний не читает комментарии и время задачи', async () => {
    expect(DENIED).toContain((await w.e3.agent.get(`/api/tasks/${taskId}/comments`)).status);
    expect(DENIED).toContain((await w.e3.agent.get(`/api/tasks/${taskId}/time`)).status);
  });
});

describe('Задачи: правка', () => {
  it('исполнитель не меняет поля задачи', async () => {
    const res = await w.e1.agent.patch(`/api/tasks/${taskId}`).send({ title: 'Взлом' });
    expect(res.status).toBe(403);
  });

  it.each([
    ['коллега', () => w.e2],
    ['склад', () => w.wh],
    ['руководитель чужого отдела', () => w.mgrB],
    ['сотрудник чужого отдела', () => w.e3],
  ] as const)('%s не меняет чужую задачу', async (_name, actor) => {
    const res = await actor().agent.patch(`/api/tasks/${taskId}`).send({ title: 'Взлом' });
    expect(DENIED).toContain(res.status);
  });

  it('руководитель-наблюдатель по отделу не правит задачу, где он не участник', async () => {
    const res = await w.mgr.agent.patch(`/api/tasks/${peerTaskId}`).send({ title: 'Взлом' });
    expect(res.status).toBe(403);
  });

  it('постановщик и администратор меняют задачу', async () => {
    const byCreator = await w.mgr.agent.patch(`/api/tasks/${taskId}`).send({ priority: 'high' });
    expect(byCreator.status).toBe(200);
    const byAdmin = await w.admin.agent
      .patch(`/api/tasks/${taskId}`)
      .send({ title: 'Задача отдела А (уточнена)' });
    expect(byAdmin.status).toBe(200);
    const card = await w.e1.agent.get(`/api/tasks/${taskId}`);
    expect(card.body.title).toBe('Задача отдела А (уточнена)');
  });

  it('посторонний не пишет комментарий и не записывает время', async () => {
    const comment = await w.e3.agent
      .post(`/api/tasks/${taskId}/comments`)
      .send({ body: { json: {}, html: '<p>привет</p>' } });
    expect(DENIED).toContain(comment.status);
    const time = await w.e3.agent
      .post(`/api/tasks/${taskId}/time`)
      .send({ start: new Date().toISOString(), minutes: 10 });
    expect(DENIED).toContain(time.status);
  });

  it('реакции на комментарий: ставятся, снимаются, посторонним недоступны', async () => {
    const created = await w.e1.agent
      .post(`/api/tasks/${taskId}/comments`)
      .send({ body: { json: {}, html: '<p>готово</p>' } });
    expect(created.status).toBe(201);
    expect(created.body.reactions).toEqual([]);
    const url = `/api/comments/${created.body.id as string}/reactions`;

    expect((await w.e1.agent.post(url).send({ emoji: '👍' })).status).toBe(200);
    const second = await w.admin.agent.post(url).send({ emoji: '👍' });
    expect(second.body.reactions).toHaveLength(1);
    expect(second.body.reactions[0].emoji).toBe('👍');
    expect(second.body.reactions[0].users).toHaveLength(2);

    expect(DENIED).toContain((await w.e3.agent.post(url).send({ emoji: '👍' })).status);
    expect((await w.e1.agent.post(url).send({ emoji: '' })).status).toBe(400);

    const removed = await w.e1.agent.post(url).send({ emoji: '👍' });
    expect(removed.body.reactions[0].users).toHaveLength(1);
    const list = await w.admin.agent.get(`/api/tasks/${taskId}/comments`);
    const found = (list.body as { id: string; reactions: unknown[] }[]).find(
      (item) => item.id === created.body.id,
    );
    expect(found?.reactions).toHaveLength(1);
  });
});

describe('Задачи: жизненный цикл', () => {
  it('посторонние не меняют статус', async () => {
    for (const actor of [w.e2, w.e3, w.mgrB, w.wh]) {
      expect(DENIED).toContain((await setStatus(actor, taskId, 'in_progress')).status);
    }
  });

  it('руководитель-неучастник не двигает задачу своего отдела', async () => {
    expect((await setStatus(w.mgr, peerTaskId, 'in_progress')).status).toBe(403);
  });

  it('исполнитель начинает работу, но не закрывает задачу сам', async () => {
    expect((await setStatus(w.e1, taskId, 'done')).status).toBe(403);
    const started = await setStatus(w.e1, taskId, 'in_progress');
    expect(started.status).toBe(200);
    expect(started.body.status).toBe('in_progress');
    expect((await setStatus(w.e1, taskId, 'done')).status).toBe(403);
  });

  it('постановщик не выполняет задачу за исполнителя', async () => {
    expect((await setStatus(w.mgr, taskId, 'review')).status).toBe(403);
  });

  it('исполнитель отправляет на проверку и не принимает сам', async () => {
    const sent = await setStatus(w.e1, taskId, 'review');
    expect(sent.status).toBe(200);
    expect(sent.body.status).toBe('review');
    expect((await setStatus(w.e1, taskId, 'done')).status).toBe(403);
    expect((await setStatus(w.e1, taskId, 'in_progress', 'передумал')).status).toBe(403);
  });

  it('возврат в работу требует комментария', async () => {
    expect((await setStatus(w.mgr, taskId, 'in_progress')).status).toBe(400);
    const returned = await setStatus(w.mgr, taskId, 'in_progress', 'Доделать отчёт');
    expect(returned.status).toBe(200);
    expect(returned.body.status).toBe('in_progress');
  });

  it('постановщик принимает работу', async () => {
    expect((await setStatus(w.e1, taskId, 'review')).status).toBe(200);
    const accepted = await setStatus(w.mgr, taskId, 'done');
    expect(accepted.status).toBe(200);
    expect(accepted.body.status).toBe('done');
  });

  it('завершённую задачу возобновляет постановщик или администратор, но не исполнитель', async () => {
    expect((await setStatus(w.e1, taskId, 'in_progress')).status).toBe(403);
    expect((await setStatus(w.mgr, taskId, 'in_progress')).status).toBe(200);
  });

  it('администратор переводит задачу в любой статус', async () => {
    for (const status of ['new', 'review', 'done', 'new']) {
      const moved = await setStatus(w.admin, taskId, status, 'Перевод администратором');
      expect(moved.status).toBe(200);
      expect(moved.body.status).toBe(status);
    }
  });

  it('постановщик — единственный исполнитель закрывает задачу сразу', async () => {
    const own = await w.e2.agent.post('/api/tasks').send({ title: 'Личная задача' });
    expect(own.status).toBe(201);
    const id = own.body.id as string;
    expect((await setStatus(w.e2, id, 'in_progress')).status).toBe(200);
    const done = await setStatus(w.e2, id, 'done');
    expect(done.status).toBe(200);
    expect(done.body.status).toBe('done');
  });
});

describe('Задачи: склад действует как сотрудник', () => {
  let whTask: string;

  beforeAll(async () => {
    const created = await w.admin.agent
      .post('/api/tasks')
      .send({ title: 'Принять поставку', assigneeIds: [w.wh.id] });
    expect(created.status).toBe(201);
    whTask = created.body.id as string;
  });

  it('видит и выполняет свою задачу', async () => {
    expect((await w.wh.agent.get(`/api/tasks/${whTask}`)).status).toBe(200);
    expect((await setStatus(w.wh, whTask, 'in_progress')).status).toBe(200);
    expect((await setStatus(w.wh, whTask, 'review')).status).toBe(200);
  });

  it('не правит, не принимает и не удаляет её', async () => {
    expect((await w.wh.agent.patch(`/api/tasks/${whTask}`).send({ title: 'x' })).status).toBe(403);
    expect((await setStatus(w.wh, whTask, 'done')).status).toBe(403);
    expect((await w.wh.agent.delete(`/api/tasks/${whTask}`)).status).toBe(403);
  });

  it('не управляет пользователями и не видит журнал', async () => {
    expect((await w.wh.agent.get('/api/users')).status).toBe(403);
    expect((await w.wh.agent.get('/api/audit')).status).toBe(403);
  });
});

describe('Задачи: удаление', () => {
  it('исполнитель и посторонние не удаляют', async () => {
    expect((await w.e1.agent.delete(`/api/tasks/${taskId}`)).status).toBe(403);
    for (const actor of [w.e2, w.e3, w.mgrB]) {
      expect(DENIED).toContain((await actor.agent.delete(`/api/tasks/${taskId}`)).status);
    }
    expect((await w.mgr.agent.delete(`/api/tasks/${peerTaskId}`)).status).toBe(403);
    expect((await w.admin.agent.get(`/api/tasks/${taskId}`)).status).toBe(200);
  });

  it('постановщик удаляет свою задачу, администратор — любую', async () => {
    expect((await w.mgr.agent.delete(`/api/tasks/${taskId}`)).status).toBeLessThan(300);
    expect((await w.admin.agent.get(`/api/tasks/${taskId}`)).status).toBe(404);
    expect((await w.admin.agent.delete(`/api/tasks/${peerTaskId}`)).status).toBeLessThan(300);
  });
});
