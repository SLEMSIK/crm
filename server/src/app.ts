import cookieParser from 'cookie-parser';
import express, { Router } from 'express';
import helmet from 'helmet';
import { pinoHttp } from 'pino-http';
import { env } from './config/env';
import { logger } from './lib/logger';
import { requireAuth, requirePasswordChanged, requirePermission } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/error';
import { calendarRouter, eventsRouter } from './routes/calendar';
import { authRouter } from './routes/auth';
import { departmentsRouter } from './routes/departments';
import { employeesRouter } from './routes/employees';
import { filesRouter } from './routes/files';
import { invitesRouter } from './routes/invites';
import { projectsRouter } from './routes/projects';
import { messengerRouter } from './routes/messenger';
import { counterpartiesRouter, paymentsRouter } from './routes/payments';
import { profileRouter } from './routes/profile';
import {
  analyticsRouter,
  auditRouter,
  dashboardRouter,
  navCountersRouter,
  notificationPrefsRouter,
  notificationsRouter,
  publicRouter,
  settingsAdminRouter,
  settingsRouter,
} from './routes/system';
import {
  commentsRouter,
  presetsRouter,
  recurringRouter,
  tasksRouter,
  timeEntriesRouter,
  timerRouter,
} from './routes/tasks';
import { usersRouter } from './routes/users';

export function createApp() {
  const app = express();

  // В production запросы приходят через Nginx на той же машине.
  app.set('trust proxy', 'loopback');
  app.disable('x-powered-by');
  app.set('etag', false);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          // Предпросмотр PDF и изображений открывается во фрейме клиента.
          frameAncestors: ["'self'", env.CLIENT_URL],
        },
      },
      crossOriginResourcePolicy: { policy: 'same-site' },
      xFrameOptions: false,
    }),
  );
  app.use(
    pinoHttp({
      logger,
      customLogLevel: (_req, res, error) =>
        error || res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      serializers: {
        req: (req: { method: string; url: string }) => ({ method: req.method, url: req.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
    }),
  );
  app.use(express.json({ limit: '1mb' }));
  app.use(cookieParser());

  const api = Router();
  api.get('/health', (_req, res) => {
    res.json({ status: 'ok' });
  });

  // Авторизация и приглашения сами решают, какие эндпоинты публичные.
  api.use('/auth', authRouter);
  api.use('/invites', invitesRouter);
  api.use('/public', publicRouter);

  // Всё остальное — только для вошедших и сменивших временный пароль.
  const secured = Router();
  secured.use(requireAuth, requirePasswordChanged);
  secured.use('/profile/notifications', notificationPrefsRouter);
  secured.use('/profile', profileRouter);
  secured.use('/notifications', notificationsRouter);
  secured.use('/nav-counters', navCountersRouter);
  secured.use('/dashboard', dashboardRouter);
  secured.use('/analytics', analyticsRouter);
  secured.use('/settings', settingsRouter);
  secured.use('/settings', requirePermission('settings.manage'), settingsAdminRouter);
  secured.use('/audit', requirePermission('audit.view'), auditRouter);
  secured.use('/employees', employeesRouter);
  secured.use('/departments', departmentsRouter);
  secured.use('/files', filesRouter);
  secured.use('/tasks', tasksRouter);
  secured.use('/comments', commentsRouter);
  secured.use('/timer', timerRouter);
  secured.use('/time-entries', timeEntriesRouter);
  secured.use('/recurring-rules', recurringRouter);
  secured.use('/task-presets', presetsRouter);
  secured.use('/events', eventsRouter);
  secured.use('/calendar', calendarRouter);
  secured.use('/counterparties', counterpartiesRouter);
  secured.use('/payments', paymentsRouter);
  secured.use('/messenger', messengerRouter);
  secured.use('/projects', projectsRouter);
  secured.use('/users', requirePermission('users.manage'), usersRouter);
  api.use(secured);

  app.use('/api', api);
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
