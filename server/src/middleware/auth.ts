import type { NextFunction, Request, Response } from 'express';
import { can, type Permission } from '@crm/shared';
import { forbidden, unauthorized } from '../lib/errors';
import { ACCESS_COOKIE, authenticateAccessToken, type AuthContext } from '../services/sessions';

declare module 'express-serve-static-core' {
  interface Request {
    auth?: AuthContext;
  }
}

/** Требует действующую сессию. Статус пользователя проверяется на каждом запросе. */
export function requireAuth(req: Request, _res: Response, next: NextFunction): void {
  const cookies = req.cookies as Record<string, string | undefined>;
  req.auth = authenticateAccessToken(cookies[ACCESS_COOKIE]);
  next();
}

/**
 * Пока пользователь не сменил временный пароль, ему доступны только
 * эндпоинты авторизации (они подключены без этой проверки).
 */
export function requirePasswordChanged(req: Request, _res: Response, next: NextFunction): void {
  if (currentUser(req).mustChangePassword) {
    throw forbidden('Сначала смените временный пароль');
  }
  next();
}

export const requirePermission =
  (permission: Permission) =>
  (req: Request, _res: Response, next: NextFunction): void => {
    if (!can(currentUser(req).role, permission)) throw forbidden();
    next();
  };

export function currentUser(req: Request) {
  if (!req.auth) throw unauthorized();
  return req.auth.user;
}

export function currentAuth(req: Request): AuthContext {
  if (!req.auth) throw unauthorized();
  return req.auth;
}
