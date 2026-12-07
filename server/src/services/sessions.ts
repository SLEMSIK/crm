import type { CookieOptions, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { and, eq, lt, ne, or } from 'drizzle-orm';
import { env } from '../config/env';
import { db } from '../db';
import { sessions, users, type SessionRow, type UserRow } from '../db/schema';
import { hashToken, randomToken } from '../lib/crypto';
import { unauthorized } from '../lib/errors';

export const ACCESS_COOKIE = 'crm_access';
export const REFRESH_COOKIE = 'crm_refresh';
const REFRESH_COOKIE_PATH = '/api/auth';

/** Сколько старый refresh-токен ещё принимается после ротации (гонка двух вкладок). */
const ROTATION_GRACE_MS = 30_000;

interface AccessPayload {
  sub: string;
  sid: string;
}

export interface AuthContext {
  user: UserRow;
  sessionId: string;
}

const refreshLifetimeMs = (remember: boolean) =>
  remember ? env.REFRESH_TOKEN_TTL_DAYS * 86_400_000 : env.SESSION_TTL_HOURS * 3_600_000;

function signAccessToken(userId: string, sessionId: string): string {
  const payload: AccessPayload = { sub: userId, sid: sessionId };
  return jwt.sign(payload, env.JWT_ACCESS_SECRET, {
    expiresIn: env.ACCESS_TOKEN_TTL_MIN * 60,
  });
}

function baseCookie(remember: boolean): CookieOptions {
  return {
    httpOnly: true,
    secure: env.isProduction,
    sameSite: 'lax',
    // Без «Запомнить меня» cookie живёт до закрытия браузера.
    maxAge: remember ? refreshLifetimeMs(true) : undefined,
  };
}

function setAuthCookies(
  res: Response,
  tokens: { access: string; refresh?: string },
  remember: boolean,
): void {
  res.cookie(ACCESS_COOKIE, tokens.access, { ...baseCookie(remember), path: '/' });
  if (tokens.refresh) {
    res.cookie(REFRESH_COOKIE, tokens.refresh, {
      ...baseCookie(remember),
      path: REFRESH_COOKIE_PATH,
    });
  }
}

export function clearAuthCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { path: '/' });
  res.clearCookie(REFRESH_COOKIE, { path: REFRESH_COOKIE_PATH });
}

/** Создаёт сессию и выставляет cookie. */
export function startSession(req: Request, res: Response, user: UserRow, remember: boolean): void {
  const refresh = randomToken();
  const session = db
    .insert(sessions)
    .values({
      userId: user.id,
      tokenHash: hashToken(refresh),
      remember,
      expiresAt: new Date(Date.now() + refreshLifetimeMs(remember)),
      ip: req.ip ?? null,
      userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
    })
    .returning()
    .get();

  setAuthCookies(res, { access: signAccessToken(user.id, session.id), refresh }, remember);
}

/** Проверяет access-токен, существование сессии и статус пользователя. */
export function authenticateAccessToken(token: string | undefined): AuthContext {
  if (!token) throw unauthorized();

  let payload: AccessPayload;
  try {
    payload = jwt.verify(token, env.JWT_ACCESS_SECRET) as AccessPayload;
  } catch (error) {
    if (error instanceof jwt.TokenExpiredError) {
      throw unauthorized('Сессия истекла', 'token_expired');
    }
    throw unauthorized();
  }

  const row = db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.id, payload.sid), eq(sessions.userId, payload.sub)))
    .get();

  if (!row || row.session.expiresAt.getTime() < Date.now()) throw unauthorized();
  if (row.user.status !== 'active') throw unauthorized('Учётная запись заблокирована', 'blocked');

  return { user: row.user, sessionId: row.session.id };
}

/** Обновляет пару токенов по refresh-cookie (с ротацией). Возвращает пользователя. */
export function refreshSession(req: Request, res: Response): AuthContext {
  const cookies = req.cookies as Record<string, string | undefined>;
  const refresh = cookies[REFRESH_COOKIE];
  if (!refresh) throw unauthorized();

  const tokenHash = hashToken(refresh);
  const row = db
    .select({ session: sessions, user: users })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(or(eq(sessions.tokenHash, tokenHash), eq(sessions.prevTokenHash, tokenHash)))
    .get();

  const fail = () => {
    clearAuthCookies(res);
    return unauthorized();
  };

  if (!row) throw fail();
  const { session, user } = row;

  if (session.expiresAt.getTime() < Date.now()) {
    revokeSession(session.id);
    throw fail();
  }
  if (user.status !== 'active') {
    revokeUserSessions(user.id);
    throw fail();
  }

  const access = signAccessToken(user.id, session.id);

  if (session.tokenHash !== tokenHash) {
    // Пришёл предыдущий токен. Сразу после ротации это гонка вкладок: новый refresh уже
    // лежит в общей cookie, выдаём только access. Позже — повторное использование
    // украденного токена: завершаем сессию.
    const withinGrace =
      session.rotatedAt !== null && Date.now() - session.rotatedAt.getTime() < ROTATION_GRACE_MS;
    if (!withinGrace) {
      revokeSession(session.id);
      throw fail();
    }
    setAuthCookies(res, { access }, session.remember);
    return { user, sessionId: session.id };
  }

  const nextRefresh = randomToken();
  db.update(sessions)
    .set({
      tokenHash: hashToken(nextRefresh),
      prevTokenHash: tokenHash,
      rotatedAt: new Date(),
      expiresAt: new Date(Date.now() + refreshLifetimeMs(session.remember)),
    })
    .where(eq(sessions.id, session.id))
    .run();

  setAuthCookies(res, { access, refresh: nextRefresh }, session.remember);
  return { user, sessionId: session.id };
}

export function revokeSession(sessionId: string): void {
  db.delete(sessions).where(eq(sessions.id, sessionId)).run();
}

/** Завершает все сессии пользователя; exceptSessionId — оставить текущую. */
export function revokeUserSessions(userId: string, exceptSessionId?: string): SessionRow[] {
  const condition = exceptSessionId
    ? and(eq(sessions.userId, userId), ne(sessions.id, exceptSessionId))
    : eq(sessions.userId, userId);
  return db.delete(sessions).where(condition).returning().all();
}

export function purgeExpiredSessions(): void {
  db.delete(sessions).where(lt(sessions.expiresAt, new Date())).run();
}
