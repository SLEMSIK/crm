import { Router, type RequestHandler } from 'express';
import { and, count, desc, eq } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import {
  ROLE_LABELS,
  createInviteSchema,
  idSchema,
  inviteListQuerySchema,
  registerByInviteSchema,
  type AuthResponse,
  type CreateInviteResponse,
  type InviteCheckResponse,
  type InviteDto,
  type Paginated,
} from '@crm/shared';
import { db } from '../db';
import { departments, invites, users, type InviteRow, type UserRow } from '../db/schema';
import { hashPassword, hashToken, randomToken } from '../lib/crypto';
import { buildSearchText, findUserWithDepartment, toUserBrief, toUserDto } from '../lib/dto';
import { AppError, conflict, notFound, parse } from '../lib/errors';
import { requireAuth, requirePasswordChanged, requirePermission } from '../middleware/auth';
import { inviteLimiter } from '../middleware/rateLimit';
import { audit } from '../services/audit';
import { notify } from '../services/notify';
import { startSession } from '../services/sessions';

export const invitesRouter = Router();

const creator = alias(users, 'creator');
const invitee = alias(users, 'invitee');

const selectInvites = () =>
  db
    .select({
      invite: invites,
      departmentName: departments.name,
      createdBy: creator,
      usedBy: invitee,
    })
    .from(invites)
    .leftJoin(departments, eq(invites.departmentId, departments.id))
    .leftJoin(creator, eq(invites.createdById, creator.id))
    .leftJoin(invitee, eq(invites.usedById, invitee.id));

function toInviteDto(row: {
  invite: InviteRow;
  departmentName: string | null;
  createdBy: UserRow | null;
  usedBy: UserRow | null;
}): InviteDto {
  return {
    id: row.invite.id,
    role: row.invite.role,
    departmentId: row.invite.departmentId,
    departmentName: row.departmentName,
    status: row.invite.status,
    createdAt: row.invite.createdAt.toISOString(),
    createdBy: row.createdBy ? toUserBrief(row.createdBy) : null,
    usedBy: row.usedBy ? toUserBrief(row.usedBy) : null,
    usedAt: row.invite.usedAt?.toISOString() ?? null,
  };
}

function findInviteDto(id: string): InviteDto {
  const row = selectInvites().where(eq(invites.id, id)).get();
  if (!row) throw notFound('Приглашение не найдено');
  return toInviteDto(row);
}

const invalidInvite = () =>
  new AppError(410, 'invite_invalid', 'Ссылка-приглашение недействительна или уже использована');

// ───── Публичные эндпоинты ─────

invitesRouter.get('/check/:token', inviteLimiter, (req, res) => {
  const token = String(req.params.token);
  const row = selectInvites()
    .where(and(eq(invites.tokenHash, hashToken(token)), eq(invites.status, 'active')))
    .get();

  const body: InviteCheckResponse = row
    ? { valid: true, role: row.invite.role, departmentName: row.departmentName }
    : { valid: false };
  res.json(body);
});

invitesRouter.post('/register', inviteLimiter, async (req, res) => {
  const input = parse(registerByInviteSchema, req.body);
  const tokenHash = hashToken(input.token);
  const passwordHash = await hashPassword(input.password);

  // Одна транзакция: приглашение гасится атомарно, повторная регистрация невозможна.
  const user = db.transaction((tx) => {
    const invite = tx
      .select()
      .from(invites)
      .where(and(eq(invites.tokenHash, tokenHash), eq(invites.status, 'active')))
      .get();
    if (!invite) throw invalidInvite();

    const existing = tx
      .select({ id: users.id })
      .from(users)
      .where(eq(users.email, input.email))
      .get();
    if (existing) {
      throw conflict('Пользователь с таким email уже зарегистрирован', {
        email: 'Этот email уже занят',
      });
    }

    const created = tx
      .insert(users)
      .values({
        email: input.email,
        passwordHash,
        role: invite.role,
        departmentId: invite.departmentId,
        searchText: buildSearchText({
          lastName: '',
          firstName: '',
          middleName: '',
          email: input.email,
        }),
        lastLoginAt: new Date(),
      })
      .returning()
      .get();

    const used = tx
      .update(invites)
      .set({ status: 'used', usedById: created.id, usedAt: new Date() })
      .where(and(eq(invites.id, invite.id), eq(invites.status, 'active')))
      .returning({ id: invites.id })
      .all();
    if (used.length === 0) throw invalidInvite();

    return { created, invite };
  });

  startSession(req, res, user.created, false);

  audit({
    req,
    actorId: user.created.id,
    action: 'invite_use',
    entityType: 'invite',
    entityId: user.invite.id,
    summary: `Регистрация по приглашению: ${user.created.email} (${ROLE_LABELS[user.created.role]})`,
  });
  if (user.invite.createdById) {
    notify({
      userIds: [user.invite.createdById],
      type: 'invite_used',
      title: 'Приглашение использовано',
      body: `${user.created.email} зарегистрировался в системе`,
      link: '/users',
      entityType: 'user',
      entityId: user.created.id,
      actorId: user.created.id,
    });
  }

  const dto = findUserWithDepartment(user.created.id);
  if (!dto) throw notFound();
  const body: AuthResponse = { user: toUserDto(dto) };
  res.status(201).json(body);
});

// ───── Управление приглашениями (admin) ─────

const adminOnly: RequestHandler[] = [
  requireAuth,
  requirePasswordChanged,
  requirePermission('invites.manage'),
];

invitesRouter.get('/', ...adminOnly, (req, res) => {
  const query = parse(inviteListQuerySchema, req.query);
  const where = query.status ? eq(invites.status, query.status) : undefined;

  const total = db.select({ value: count() }).from(invites).where(where).get()?.value ?? 0;
  const rows = selectInvites()
    .where(where)
    .orderBy(desc(invites.createdAt))
    .limit(query.limit)
    .offset((query.page - 1) * query.limit)
    .all();

  const body: Paginated<InviteDto> = {
    items: rows.map(toInviteDto),
    total,
    page: query.page,
    limit: query.limit,
  };
  res.json(body);
});

invitesRouter.post('/', ...adminOnly, (req, res) => {
  const input = parse(createInviteSchema, req.body);

  if (input.departmentId) {
    const department = db
      .select({ id: departments.id })
      .from(departments)
      .where(eq(departments.id, input.departmentId))
      .get();
    if (!department) throw notFound('Отдел не найден');
  }

  const token = randomToken();
  const invite = db
    .insert(invites)
    .values({
      tokenHash: hashToken(token),
      role: input.role,
      departmentId: input.departmentId ?? null,
      createdById: req.auth?.user.id ?? null,
    })
    .returning()
    .get();

  audit({
    req,
    action: 'invite_create',
    entityType: 'invite',
    entityId: invite.id,
    summary: `Создано приглашение с ролью «${ROLE_LABELS[invite.role]}»`,
  });

  const body: CreateInviteResponse = { invite: findInviteDto(invite.id), token };
  res.status(201).json(body);
});

invitesRouter.post('/:id/revoke', ...adminOnly, (req, res) => {
  const id = parse(idSchema, req.params.id);
  const revoked = db
    .update(invites)
    .set({ status: 'revoked' })
    .where(and(eq(invites.id, id), eq(invites.status, 'active')))
    .returning()
    .all();

  if (revoked.length === 0) {
    const exists = db.select({ id: invites.id }).from(invites).where(eq(invites.id, id)).get();
    if (!exists) throw notFound('Приглашение не найдено');
    throw conflict('Отозвать можно только активное приглашение');
  }

  audit({
    req,
    action: 'invite_revoke',
    entityType: 'invite',
    entityId: id,
    summary: 'Приглашение отозвано',
    changes: { status: { from: 'active', to: 'revoked' } },
  });

  res.json(findInviteDto(id));
});
