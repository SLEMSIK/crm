import request from 'supertest';
import type { Role } from '@crm/shared';
import { createApp } from '../src/app';
import { runMigrations } from '../src/db';
import { ensureFirstAdmin } from '../src/services/bootstrap';

export type Agent = ReturnType<typeof request.agent>;

/** Вошедший пользователь: агент хранит cookie сессии. */
export interface Actor {
  agent: Agent;
  id: string;
}

export interface World {
  app: ReturnType<typeof createApp>;
  /** Запросы без входа. */
  anonymous: Agent;
  admin: Actor;
  depA: string;
  depB: string;
  /** Руководитель отдела А. */
  mgr: Actor;
  /** Руководитель отдела Б. */
  mgrB: Actor;
  /** Сотрудники отдела А. */
  e1: Actor;
  e2: Actor;
  /** Сотрудник отдела Б. */
  e3: Actor;
  /** Склад (отдел А) — права как у сотрудника. */
  wh: Actor;
}

export const ADMIN_EMAIL = 'admin@test.local';
export const ADMIN_PASSWORD = 'Admin-test-2026';
export const USER_PASSWORD = 'Test-pass-2026';

/** Минимальный корректный PDF. */
export const PDF = Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n');
/** Заголовок PNG. */
export const PNG = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52,
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, 0x08, 0x06, 0x00, 0x00, 0x00, 0x1f, 0x15, 0xc4,
  0x89,
]);

export const html = (text: string) => ({ json: {}, html: text });

/** Поднимает приложение на чистой базе и создаёт пользователей всех ролей. */
export async function createWorld(): Promise<World> {
  runMigrations();
  await ensureFirstAdmin();
  const app = createApp();

  const adminAgent = request.agent(app);
  const login = await adminAgent
    .post('/api/auth/login')
    .send({ email: ADMIN_EMAIL, password: ADMIN_PASSWORD });
  if (login.status !== 200) throw new Error(`Вход администратора: ${login.status}`);
  const admin: Actor = { agent: adminAgent, id: login.body.user.id as string };

  const department = async (name: string): Promise<string> => {
    const res = await admin.agent.post('/api/departments').send({ name });
    if (res.status !== 201) throw new Error(`Отдел «${name}»: ${res.status}`);
    return res.body.id as string;
  };
  const depA = await department('Отдел А');
  const depB = await department('Отдел Б');

  let seq = 0;
  const user = async (role: Role, departmentId: string, lastName: string): Promise<Actor> => {
    seq += 1;
    const invite = await admin.agent.post('/api/invites').send({ role, departmentId });
    if (invite.status !== 201) throw new Error(`Приглашение: ${invite.status}`);
    const agent = request.agent(app);
    const registered = await agent.post('/api/invites/register').send({
      token: invite.body.token as string,
      email: `user${seq}@test.local`,
      password: USER_PASSWORD,
    });
    if (registered.status >= 300) throw new Error(`Регистрация: ${registered.status}`);
    await agent.patch('/api/profile').send({ lastName, firstName: 'Тест' });
    return { agent, id: registered.body.user.id as string };
  };

  return {
    app,
    anonymous: request.agent(app),
    admin,
    depA,
    depB,
    mgr: await user('manager', depA, 'Руководитель'),
    mgrB: await user('manager', depB, 'РуководительБ'),
    e1: await user('employee', depA, 'Первый'),
    e2: await user('employee', depA, 'Второй'),
    e3: await user('employee', depB, 'Чужой'),
    wh: await user('warehouse', depA, 'Склад'),
  };
}

/** Загружает файл и возвращает ответ сервера. */
export function uploadFile(actor: Actor, filename = 'счёт.pdf', content: Buffer = PDF) {
  return actor.agent.post('/api/files').attach('file', content, { filename });
}

/** Загружает корректный PDF и возвращает id файла. */
export async function uploadPdf(actor: Actor, filename = 'счёт.pdf'): Promise<string> {
  const res = await uploadFile(actor, filename);
  if (res.status !== 201) throw new Error(`Загрузка файла: ${res.status}`);
  return res.body.id as string;
}

/** Отказ в доступе: сервер отвечает 403 либо скрывает объект за 404. */
export const DENIED = [403, 404];
