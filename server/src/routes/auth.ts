import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { changePasswordSchema, loginSchema, type AuthResponse } from '@crm/shared';
import { db } from '../db';
import { users } from '../db/schema';
import { hashPassword, randomToken, verifyPassword } from '../lib/crypto';
import { findUserWithDepartment, toUserDto } from '../lib/dto';
import { AppError, badRequest, parse, unauthorized } from '../lib/errors';
import { currentAuth, requireAuth } from '../middleware/auth';
import { authLimiter, loginLimiter } from '../middleware/rateLimit';
import { disconnectSession, disconnectSessions } from '../realtime/io';
import { audit } from '../services/audit';
import {
  clearAuthCookies,
  refreshSession,
  revokeSession,
  revokeUserSessions,
  startSession,
} from '../services/sessions';

export const authRouter = Router();

/** Хеш для сравнения, когда пользователя нет: время ответа не выдаёт существование email. */
const DUMMY_HASH = await hashPassword(randomToken());

function authResponse(userId: string): AuthResponse {
  const user = findUserWithDepartment(userId);
  if (!user) throw unauthorized();
  return { user: toUserDto(user) };
}

authRouter.post('/login', loginLimiter, async (req, res) => {
  const input = parse(loginSchema, req.body);
  const user = db.select().from(users).where(eq(users.email, input.email)).get();

  const passwordOk = await verifyPassword(input.password, user?.passwordHash ?? DUMMY_HASH);

  if (!user || !passwordOk) {
    audit({
      req,
      actorId: user?.id ?? null,
      action: 'login_failed',
      entityType: 'auth',
      entityId: user?.id ?? null,
      summary: `Неудачная попытка входа: ${input.email}`,
    });
    throw new AppError(401, 'invalid_credentials', 'Неверный email или пароль');
  }

  if (user.status !== 'active') {
    audit({
      req,
      actorId: user.id,
      action: 'login_failed',
      entityType: 'auth',
      entityId: user.id,
      summary: `Попытка входа заблокированного пользователя: ${user.email}`,
    });
    throw new AppError(403, 'blocked', 'Учётная запись заблокирована. Обратитесь к администратору');
  }

  db.update(users).set({ lastLoginAt: new Date() }).where(eq(users.id, user.id)).run();
  startSession(req, res, user, input.remember);
  audit({
    req,
    actorId: user.id,
    action: 'login',
    entityType: 'auth',
    entityId: user.id,
    summary: `Вход в систему: ${user.email}`,
  });

  res.json(authResponse(user.id));
});

authRouter.post('/refresh', authLimiter, (req, res) => {
  const { user } = refreshSession(req, res);
  res.json(authResponse(user.id));
});

authRouter.post('/logout', (req, res) => {
  // Выход должен срабатывать и с истёкшим access-токеном, поэтому сессию ищем мягко.
  try {
    requireAuth(req, res, () => undefined);
  } catch {
    req.auth = undefined;
  }

  if (req.auth) {
    revokeSession(req.auth.sessionId);
    disconnectSession(req.auth.sessionId);
    audit({
      req,
      action: 'logout',
      entityType: 'auth',
      entityId: req.auth.user.id,
      summary: `Выход из системы: ${req.auth.user.email}`,
    });
  }

  clearAuthCookies(res);
  res.status(204).end();
});

authRouter.get('/me', requireAuth, (req, res) => {
  res.json(authResponse(currentAuth(req).user.id));
});

authRouter.post('/change-password', authLimiter, requireAuth, async (req, res) => {
  const { user, sessionId } = currentAuth(req);
  const input = parse(changePasswordSchema, req.body);

  if (!(await verifyPassword(input.currentPassword, user.passwordHash))) {
    throw badRequest('Текущий пароль указан неверно', {
      currentPassword: 'Неверный текущий пароль',
    });
  }
  if (input.currentPassword === input.newPassword) {
    throw badRequest('Новый пароль должен отличаться от текущего', {
      newPassword: 'Пароль совпадает с текущим',
    });
  }

  db.update(users)
    .set({ passwordHash: await hashPassword(input.newPassword), mustChangePassword: false })
    .where(eq(users.id, user.id))
    .run();

  // Остальные устройства разлогиниваются, текущая сессия остаётся.
  const revoked = revokeUserSessions(user.id, sessionId);
  disconnectSessions(
    revoked.map((session) => session.id),
    'Пароль был изменён. Войдите заново',
  );

  audit({
    req,
    action: 'password_change',
    entityType: 'user',
    entityId: user.id,
    summary: `Пользователь сменил пароль: ${user.email}`,
  });

  res.json(authResponse(user.id));
});
