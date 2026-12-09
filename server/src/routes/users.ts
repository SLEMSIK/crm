import { Router, type Request } from 'express';
import { and, asc, count, eq, isNull, ne, sql, type SQL } from 'drizzle-orm';
import {
  ROLE_LABELS,
  SOCKET_EVENTS,
  idSchema,
  resetPasswordSchema,
  updateUserSchema,
  userListQuerySchema,
  type Paginated,
  type UserDto,
} from '@crm/shared';
import { db, sqlite } from '../db';
import { departments, notifications, users, type UserRow } from '../db/schema';
import { hashPassword, randomToken } from '../lib/crypto';
import { findUserWithDepartment, likePattern, selectUsers, toUserDto } from '../lib/dto';
import { badRequest, conflict, notFound, parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import { disconnectUser, emitToUser, moveUserDepartment, moveUserRole } from '../realtime/io';
import { audit, diffChanges } from '../services/audit';
import { revokeUserSessions } from '../services/sessions';
import { stopTimer } from '../services/time';

/** Управление пользователями. Подключается только для admin (users.manage). */
import { removeUserFromChats } from '../services/messenger/chats';
export const usersRouter = Router();

function loadUser(req: Request): UserRow {
  const id = parse(idSchema, req.params.id);
  const user = db.select().from(users).where(eq(users.id, id)).get();
  if (!user || user.status === 'deleted') throw notFound('Пользователь не найден');
  return user;
}

function respondWithUser(id: string): UserDto {
  const user = findUserWithDepartment(id);
  if (!user) throw notFound('Пользователь не найден');
  return toUserDto(user);
}

/** В системе всегда должен оставаться хотя бы один активный администратор. */
function assertNotLastAdmin(user: UserRow): void {
  if (user.role !== 'admin' || user.status !== 'active') return;
  const others =
    db
      .select({ value: count() })
      .from(users)
      .where(and(eq(users.role, 'admin'), eq(users.status, 'active'), ne(users.id, user.id)))
      .get()?.value ?? 0;
  if (others === 0) throw conflict('Нельзя оставить систему без активного администратора');
}

usersRouter.get('/', (req, res) => {
  const query = parse(userListQuerySchema, req.query);

  const conditions: SQL[] = [ne(users.status, 'deleted')];
  if (query.search) {
    conditions.push(sql`${users.searchText} LIKE ${likePattern(query.search)} ESCAPE '\\'`);
  }
  if (query.role) conditions.push(eq(users.role, query.role));
  if (query.status) conditions.push(eq(users.status, query.status));
  if (query.departmentId === 'none') conditions.push(isNull(users.departmentId));
  else if (query.departmentId) conditions.push(eq(users.departmentId, query.departmentId));
  const where = and(...conditions);

  const total = db.select({ value: count() }).from(users).where(where).get()?.value ?? 0;
  const rows = selectUsers()
    .where(where)
    .orderBy(asc(users.lastName), asc(users.firstName), asc(users.email))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit)
    .all();

  const body: Paginated<UserDto> = {
    items: rows.map(toUserDto),
    total,
    page: query.page,
    limit: query.limit,
  };
  res.json(body);
});

usersRouter.patch('/:id', (req, res) => {
  const user = loadUser(req);
  const input = parse(updateUserSchema, req.body);

  if (input.role !== undefined && input.role !== user.role) {
    if (user.id === currentUser(req).id) throw badRequest('Нельзя изменить собственную роль');
    assertNotLastAdmin(user);
  }

  let departmentName: string | null = null;
  if (input.departmentId) {
    const department = db
      .select()
      .from(departments)
      .where(eq(departments.id, input.departmentId))
      .get();
    if (!department) throw notFound('Отдел не найден');
    departmentName = department.name;
  }

  const changes = diffChanges(user, input, ['role', 'departmentId', 'position']);
  if (Object.keys(changes).length === 0) {
    res.json(respondWithUser(user.id));
    return;
  }

  db.transaction((tx) => {
    tx.update(users).set(input).where(eq(users.id, user.id)).run();

    // Руководителем отдела может быть только менеджер, состоящий в этом отделе.
    const nextRole = input.role ?? user.role;
    const nextDepartment =
      input.departmentId === undefined ? user.departmentId : input.departmentId;
    if (nextRole !== 'manager') {
      tx.update(departments).set({ headId: null }).where(eq(departments.headId, user.id)).run();
    } else if (nextDepartment !== user.departmentId) {
      tx.update(departments)
        .set({ headId: null })
        .where(
          and(
            eq(departments.headId, user.id),
            nextDepartment ? ne(departments.id, nextDepartment) : undefined,
          ),
        )
        .run();
    }
  });

  if (changes.departmentId) {
    moveUserDepartment(user.id, user.departmentId, input.departmentId ?? null);
    changes.departmentId.to = departmentName ?? changes.departmentId.to;
  }
  if (changes.role && input.role) moveUserRole(user.id, user.role, input.role);
  if (changes.role) {
    changes.role = {
      from: ROLE_LABELS[user.role],
      to: input.role ? ROLE_LABELS[input.role] : null,
    };
  }

  audit({
    req,
    action: 'update',
    entityType: 'user',
    entityId: user.id,
    summary: `Изменён пользователь ${user.email}`,
    changes,
  });
  emitToUser(user.id, SOCKET_EVENTS.userUpdated, { id: user.id });

  res.json(respondWithUser(user.id));
});

usersRouter.post('/:id/block', (req, res) => {
  const user = loadUser(req);
  if (user.id === currentUser(req).id) throw badRequest('Нельзя заблокировать самого себя');
  if (user.status === 'blocked') throw conflict('Пользователь уже заблокирован');
  assertNotLastAdmin(user);

  db.update(users).set({ status: 'blocked' }).where(eq(users.id, user.id)).run();
  // Сессии удаляются, сокеты рвутся — пользователь вылетает из системы сразу.
  revokeUserSessions(user.id);
  disconnectUser(user.id, 'Ваша учётная запись заблокирована администратором');

  audit({
    req,
    action: 'block',
    entityType: 'user',
    entityId: user.id,
    summary: `Заблокирован пользователь ${user.email}`,
    changes: { status: { from: 'active', to: 'blocked' } },
  });

  res.json(respondWithUser(user.id));
});

usersRouter.post('/:id/unblock', (req, res) => {
  const user = loadUser(req);
  if (user.status === 'active') throw conflict('Пользователь не заблокирован');

  db.update(users).set({ status: 'active' }).where(eq(users.id, user.id)).run();
  audit({
    req,
    action: 'unblock',
    entityType: 'user',
    entityId: user.id,
    summary: `Разблокирован пользователь ${user.email}`,
    changes: { status: { from: 'blocked', to: 'active' } },
  });

  res.json(respondWithUser(user.id));
});

/**
 * Удаление пользователя. Запись не стирается: на неё ссылаются задачи, заявки и журнал.
 * Пользователь теряет вход, исчезает из списков и выборов, а его email освобождается
 * для нового приглашения. Действие необратимо.
 */
usersRouter.delete('/:id', async (req, res) => {
  const user = loadUser(req);
  if (user.id === currentUser(req).id) throw badRequest('Нельзя удалить самого себя');
  assertNotLastAdmin(user);

  stopTimer(user);
  // Случайный пароль: даже при ошибке в проверках статуса войти под записью нельзя.
  const passwordHash = await hashPassword(randomToken(24));
  const releasedEmail = `deleted-${user.id.slice(0, 8)}-${Date.now().toString(36)}@deleted.invalid`;

  sqlite.transaction(() => {
    db.update(users)
      .set({
        status: 'deleted',
        email: releasedEmail,
        passwordHash,
        phone: '',
        avatarFileId: null,
        departmentId: null,
        mustChangePassword: false,
        notificationPrefs: null,
      })
      .where(eq(users.id, user.id))
      .run();
    db.update(departments).set({ headId: null }).where(eq(departments.headId, user.id)).run();
    db.delete(notifications).where(eq(notifications.userId, user.id)).run();
  })();

  revokeUserSessions(user.id);
  disconnectUser(user.id, 'Ваша учётная запись удалена администратором');
  removeUserFromChats(user.id);

  audit({
    req,
    action: 'delete',
    entityType: 'user',
    entityId: user.id,
    summary: `Удалён пользователь ${user.email}`,
    changes: { status: { from: user.status, to: 'deleted' } },
  });

  res.status(204).end();
});

usersRouter.post('/:id/reset-password', async (req, res) => {
  const user = loadUser(req);
  const input = parse(resetPasswordSchema, req.body);
  if (user.id === currentUser(req).id) {
    throw badRequest('Собственный пароль меняется в личном кабинете');
  }

  db.update(users)
    .set({ passwordHash: await hashPassword(input.password), mustChangePassword: true })
    .where(eq(users.id, user.id))
    .run();
  revokeUserSessions(user.id);
  disconnectUser(user.id, 'Администратор сбросил ваш пароль. Войдите с временным паролем');

  audit({
    req,
    action: 'password_reset',
    entityType: 'user',
    entityId: user.id,
    summary: `Сброшен пароль пользователя ${user.email}`,
  });

  res.status(204).end();
});
