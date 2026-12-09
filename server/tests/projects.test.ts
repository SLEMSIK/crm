import { randomUUID } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  ChatDetail,
  ChatDto,
  EventOccurrenceDto,
  Paginated,
  ProjectBrief,
  ProjectDetail,
  ProjectTaskFileDto,
  TaskDetail,
  TaskListItem,
} from '@crm/shared';
import { type Actor, DENIED, type World, createWorld, html, uploadPdf } from './helpers';

let w: World;
let project: ProjectDetail;

const createProject = async (
  owner: Actor,
  members: Actor[],
  name = 'Проект',
): Promise<ProjectDetail> => {
  const res = await owner.agent
    .post('/api/projects')
    .send({ name, description: 'Описание', color: 'green', memberIds: members.map((m) => m.id) });
  expect(res.status).toBe(201);
  return res.body as ProjectDetail;
};

const HOUR = 3_600_000;
const iso = (offset: number) => new Date(Date.now() + offset).toISOString();

beforeAll(async () => {
  w = await createWorld();
  project = await createProject(w.e1, [w.e2], 'Запуск склада');
});

describe('проект и его чат', () => {
  it('создаётся вместе с чатом типа project, участники видят его в списке', async () => {
    expect(project.status).toBe('active');
    expect(project.myRole).toBe('owner');
    expect(project.membersCount).toBe(2);
    expect(project.can).toEqual({ edit: true, archive: true, createItems: true });

    const chats = (await w.e2.agent.get('/api/messenger/chats')).body as ChatDto[];
    const chat = chats.find((item) => item.id === project.chatId);
    expect(chat?.type).toBe('project');
    expect(chat?.linkedEntity).toEqual({ type: 'project', id: project.id });

    const list = (await w.e2.agent.get('/api/projects')).body as ProjectBrief[];
    expect(list.map((item) => item.id)).toContain(project.id);
    const byChat = await w.e2.agent.get(`/api/projects/by-chat/${project.chatId}`);
    expect(byChat.status).toBe(200);
    expect((byChat.body as ProjectDetail).can.edit).toBe(false);
  });

  it('посторонний и администратор системы проект не видят', async () => {
    for (const actor of [w.e3, w.admin, w.mgr]) {
      expect(DENIED).toContain((await actor.agent.get(`/api/projects/${project.id}`)).status);
      expect(DENIED).toContain(
        (await actor.agent.get(`/api/projects/by-chat/${project.chatId}`)).status,
      );
      const list = (await actor.agent.get('/api/projects')).body as ProjectBrief[];
      expect(list.map((item) => item.id)).not.toContain(project.id);
    }
  });

  it('чат типа project нельзя создать через API чатов', async () => {
    const res = await w.e1.agent
      .post('/api/messenger/chats')
      .send({ type: 'project', title: 'Обход', memberIds: [] });
    expect(res.status).toBe(400);
  });

  it('название меняет владелец, участник — нет; чат переименовывается вместе с проектом', async () => {
    const denied = await w.e2.agent.patch(`/api/projects/${project.id}`).send({ name: 'Чужое' });
    expect(denied.status).toBe(403);
    const ok = await w.e1.agent
      .patch(`/api/projects/${project.id}`)
      .send({ name: 'Запуск склада 2', startDate: iso(0), endDate: iso(30 * 24 * HOUR) });
    expect(ok.status).toBe(200);
    expect((ok.body as ProjectDetail).name).toBe('Запуск склада 2');
    const chat = (await w.e1.agent.get(`/api/messenger/chats/${project.chatId}`))
      .body as ChatDetail;
    expect(chat.title).toBe('Запуск склада 2');

    const wrong = await w.e1.agent
      .patch(`/api/projects/${project.id}`)
      .send({ startDate: iso(HOUR), endDate: iso(-HOUR) });
    expect(wrong.status).toBe(400);
  });
});

describe('задачи проекта', () => {
  let taskId: string;

  it('задачу проекта видят все участники, посторонние — нет', async () => {
    const created = await w.e1.agent
      .post('/api/tasks')
      .send({ title: 'Задача проекта', assigneeIds: [w.e1.id], projectId: project.id });
    expect(created.status).toBe(201);
    taskId = (created.body as TaskDetail).id;
    expect((created.body as TaskDetail).project?.id).toBe(project.id);

    // e2 — не исполнитель и не наблюдатель, но участник проекта.
    const detail = await w.e2.agent.get(`/api/tasks/${taskId}`);
    expect(detail.status).toBe(200);
    expect((detail.body as TaskDetail).permissions.canEdit).toBe(false);
    expect((detail.body as TaskDetail).permissions.canComment).toBe(true);

    const list = (
      await w.e2.agent.get('/api/tasks').query({ projectId: project.id, statusGroup: 'all' })
    ).body as Paginated<TaskListItem>;
    expect(list.items.map((item) => item.id)).toContain(taskId);

    expect(DENIED).toContain((await w.e3.agent.get(`/api/tasks/${taskId}`)).status);
    const foreign = (
      await w.e3.agent.get('/api/tasks').query({ projectId: project.id, statusGroup: 'all' })
    ).body as Paginated<TaskListItem>;
    expect(foreign.items).toHaveLength(0);
  });

  it('участник проекта комментирует задачу, но не редактирует её', async () => {
    const comment = await w.e2.agent
      .post(`/api/tasks/${taskId}/comments`)
      .send({ body: html('<p>Вижу задачу</p>') });
    expect(comment.status).toBe(201);
    const edit = await w.e2.agent.patch(`/api/tasks/${taskId}`).send({ title: 'Не моё' });
    expect(edit.status).toBe(403);
  });

  it('не участник не может добавить задачу в проект', async () => {
    const res = await w.e3.agent
      .post('/api/tasks')
      .send({ title: 'Чужая', assigneeIds: [w.e3.id], projectId: project.id });
    expect(res.status).toBe(400);
  });

  it('файл задачи попадает во вкладку «Файлы» и скачивается участником проекта', async () => {
    const fileId = await uploadPdf(w.e1, 'смета.pdf');
    const attached = await w.e1.agent.post(`/api/tasks/${taskId}/attachments`).send({ fileId });
    expect(attached.status).toBeLessThan(300);
    const page = (await w.e2.agent.get(`/api/projects/${project.id}/task-files`))
      .body as Paginated<ProjectTaskFileDto>;
    expect(page.items.map((item) => item.file.id)).toContain(fileId);
    expect(page.items[0]?.task.id).toBe(taskId);
    expect((await w.e2.agent.get(`/api/files/${fileId}/download`)).status).toBe(200);
    expect(DENIED).toContain((await w.e3.agent.get(`/api/files/${fileId}/download`)).status);
    expect(DENIED).toContain(
      (await w.e3.agent.get(`/api/projects/${project.id}/task-files`)).status,
    );
  });

  it('задачу можно убрать из проекта — участники перестают её видеть', async () => {
    const created = await w.e1.agent
      .post('/api/tasks')
      .send({ title: 'Временная', assigneeIds: [w.e1.id], projectId: project.id });
    const id = (created.body as TaskDetail).id;
    expect((await w.e2.agent.get(`/api/tasks/${id}`)).status).toBe(200);
    const moved = await w.e1.agent.patch(`/api/tasks/${id}`).send({ projectId: null });
    expect(moved.status).toBe(200);
    expect(DENIED).toContain((await w.e2.agent.get(`/api/tasks/${id}`)).status);
  });
});

describe('встречи проекта', () => {
  it('встречу проекта видят участники во вкладке и по прямой ссылке', async () => {
    const created = await w.e1.agent.post('/api/events').send({
      title: 'Планёрка проекта',
      start: iso(24 * HOUR),
      end: iso(25 * HOUR),
      projectId: project.id,
    });
    expect(created.status).toBe(201);
    const eventId = created.body.id as string;
    expect(created.body.project.id).toBe(project.id);

    const range = { from: iso(0), to: iso(60 * 24 * HOUR) };
    const list = (await w.e2.agent.get(`/api/projects/${project.id}/events`).query(range))
      .body as EventOccurrenceDto[];
    expect(list.map((item) => item.id)).toContain(eventId);
    expect((await w.e2.agent.get(`/api/events/${eventId}`)).status).toBe(200);

    expect(DENIED).toContain((await w.e3.agent.get(`/api/events/${eventId}`)).status);
    expect(DENIED).toContain(
      (await w.e3.agent.get(`/api/projects/${project.id}/events`).query(range)).status,
    );
  });

  it('не участник не может назначить встречу в проекте', async () => {
    const res = await w.e3.agent.post('/api/events').send({
      title: 'Чужая встреча',
      start: iso(24 * HOUR),
      end: iso(25 * HOUR),
      projectId: project.id,
    });
    expect(res.status).toBe(400);
  });
});

describe('архив проекта', () => {
  it('в архиве чат только для чтения, задачи и встречи не добавляются', async () => {
    const p = await createProject(w.e1, [w.e2], 'Старый проект');
    const send = (actor: Actor) =>
      actor.agent
        .post(`/api/messenger/chats/${p.chatId}/messages`)
        .send({ clientId: randomUUID(), content: html('<p>Сообщение</p>') });
    expect((await send(w.e2)).status).toBe(201);

    expect(
      (await w.e2.agent.post(`/api/projects/${p.id}/archive`).send({ archived: true })).status,
    ).toBe(403);
    const archived = await w.e1.agent
      .post(`/api/projects/${p.id}/archive`)
      .send({ archived: true });
    expect(archived.status).toBe(200);
    expect((archived.body as ProjectDetail).status).toBe('archived');
    expect((archived.body as ProjectDetail).can.createItems).toBe(false);

    expect((await send(w.e2)).status).toBe(403);
    expect((await send(w.e1)).status).toBe(403);
    const task = await w.e1.agent
      .post('/api/tasks')
      .send({ title: 'В архив', assigneeIds: [w.e1.id], projectId: p.id });
    expect(task.status).toBe(400);
    expect((await w.e1.agent.patch(`/api/projects/${p.id}`).send({ name: 'Новое' })).status).toBe(
      400,
    );

    const back = await w.e1.agent.post(`/api/projects/${p.id}/archive`).send({ archived: false });
    expect((back.body as ProjectDetail).status).toBe('active');
    expect((await send(w.e2)).status).toBe(201);
  });

  it('удаление чата проекта удаляет проект, задачи остаются без проекта', async () => {
    const p = await createProject(w.e1, [w.e2], 'Удаляемый');
    const task = await w.e1.agent
      .post('/api/tasks')
      .send({ title: 'Переживёт проект', assigneeIds: [w.e1.id], projectId: p.id });
    const taskId = (task.body as TaskDetail).id;
    const removed = await w.e1.agent.delete(`/api/messenger/chats/${p.chatId}`);
    expect(removed.status).toBeLessThan(300);
    expect(DENIED).toContain((await w.e1.agent.get(`/api/projects/${p.id}`)).status);
    const after = await w.e1.agent.get(`/api/tasks/${taskId}`);
    expect(after.status).toBe(200);
    expect((after.body as TaskDetail).project).toBeNull();
    expect(DENIED).toContain((await w.e2.agent.get(`/api/tasks/${taskId}`)).status);
  });
});
