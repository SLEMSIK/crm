import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  PREVIEWABLE_MIMES,
  analyticsQuerySchema,
  SETTINGS_SECTIONS,
  auditListQuerySchema,
  idSchema,
  notificationListQuerySchema,
  notificationPrefsSchema,
  notificationReadAllSchema,
} from '@crm/shared';
import { db } from '../db';
import { users } from '../db/schema';
import { findUserWithDepartment, resolvePrefs, toUserDto } from '../lib/dto';
import { notFound, parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import { exportAuditLogs, listAuditLogs } from '../services/auditLog';
import { absoluteFilePath, findFile } from '../services/files';
import { exportAnalytics, getAnalytics, getDashboard } from '../services/insights';
import {
  getNavCounters,
  getUnreadCounts,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
} from '../services/notifications';
import {
  getClientSettings,
  getPublicSettings,
  getSettings,
  getStorageUsage,
  updateSettings,
} from '../services/settings';

// ───── Без авторизации: страница входа ─────

export const publicRouter = Router();

publicRouter.get('/settings', (_req, res) => {
  res.json(getPublicSettings());
});

publicRouter.get('/logo', (_req, res) => {
  const { logoFileId } = getSettings().general;
  const file = logoFileId ? findFile(logoFileId) : undefined;
  if (!file || !PREVIEWABLE_MIMES.includes(file.mime)) throw notFound('Логотип не задан');
  res.sendFile(absoluteFilePath(file), {
    headers: {
      'Content-Type': file.mime,
      'Content-Disposition': 'inline',
      // Адрес меняется вместе с логотипом (?v=), поэтому кешировать можно надолго.
      'Cache-Control': 'public, max-age=86400',
      'Cross-Origin-Resource-Policy': 'cross-origin',
    },
  });
});

// ───── Уведомления ─────

export const notificationsRouter = Router();

notificationsRouter.get('/', (req, res) => {
  res.json(listNotifications(currentUser(req), parse(notificationListQuerySchema, req.query)));
});

notificationsRouter.get('/unread-count', (req, res) => {
  res.json(getUnreadCounts(currentUser(req)));
});

notificationsRouter.post('/read-all', (req, res) => {
  const { tab } = parse(notificationReadAllSchema, req.body ?? {});
  markAllNotificationsRead(currentUser(req), tab);
  res.status(204).end();
});

notificationsRouter.post('/:id/read', (req, res) => {
  markNotificationRead(currentUser(req), parse(idSchema, req.params.id));
  res.status(204).end();
});

export const navCountersRouter = Router();

navCountersRouter.get('/', (req, res) => {
  res.json(getNavCounters(currentUser(req)));
});

/** PATCH /profile/notifications — личные настройки уведомлений. */
export const notificationPrefsRouter = Router();

notificationPrefsRouter.patch('/', (req, res) => {
  const user = currentUser(req);
  const input = parse(notificationPrefsSchema, req.body);
  const current = resolvePrefs(user.notificationPrefs);
  const next = {
    ...current,
    ...input,
    categories: { ...current.categories, ...input.categories },
    messenger: { ...current.messenger, ...input.messenger },
  };
  db.update(users).set({ notificationPrefs: next }).where(eq(users.id, user.id)).run();
  const fresh = findUserWithDepartment(user.id);
  if (!fresh) throw notFound('Пользователь не найден');
  res.json(toUserDto(fresh));
});

// ───── Журнал действий (только чтение) ─────

export const auditRouter = Router();

auditRouter.get('/', (req, res) => {
  res.json(listAuditLogs(parse(auditListQuerySchema, req.query)));
});

auditRouter.get('/export', async (req, res) => {
  const buffer = await exportAuditLogs(parse(auditListQuerySchema, req.query));
  const name = `Журнал действий ${new Date().toISOString().slice(0, 10)}.xlsx`;
  res
    .status(200)
    .set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
    })
    .send(buffer);
});

// ───── Настройки ─────

/** Настройки, нужные интерфейсу любого пользователя. */
export const settingsRouter = Router();

settingsRouter.get('/', (_req, res) => {
  res.json(getClientSettings());
});

/** Управление настройками — подключается с проверкой права settings.manage. */
export const settingsAdminRouter = Router();

settingsAdminRouter.get('/full', (_req, res) => {
  res.json(getSettings());
});

settingsAdminRouter.get('/storage', async (_req, res) => {
  res.json(await getStorageUsage());
});

settingsAdminRouter.patch('/:section', async (req, res) => {
  const section = parse(z.enum(SETTINGS_SECTIONS), req.params.section);
  res.json(await updateSettings(currentUser(req), section, req.body, req));
});

// ───── Дашборд и аналитика ─────

export const dashboardRouter = Router();

dashboardRouter.get('/', (req, res) => {
  res.json(getDashboard(currentUser(req)));
});

export const analyticsRouter = Router();

analyticsRouter.get('/', (req, res) => {
  res.json(getAnalytics(currentUser(req), parse(analyticsQuerySchema, req.query)));
});

analyticsRouter.get('/export', async (req, res) => {
  const buffer = await exportAnalytics(currentUser(req), parse(analyticsQuerySchema, req.query));
  const name = `Аналитика ${new Date().toISOString().slice(0, 10)}.xlsx`;
  res
    .status(200)
    .set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(name)}`,
      'Cache-Control': 'private, no-store',
    })
    .send(buffer);
});
