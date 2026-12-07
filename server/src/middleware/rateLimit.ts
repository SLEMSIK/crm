import { rateLimit } from 'express-rate-limit';
import type { ApiErrorBody } from '@crm/shared';

const limiter = (windowMinutes: number, limit: number, message: string) =>
  rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-7',
    legacyHeaders: false,
    handler: (_req, res) => {
      const body: ApiErrorBody = { error: { code: 'too_many_requests', message } };
      res.status(429).json(body);
    },
  });

/** Вход: защита от перебора паролей. */
export const loginLimiter = limiter(
  15,
  20,
  'Слишком много попыток входа. Попробуйте через 15 минут',
);

/** Регистрация по приглашению и проверка ссылок. */
export const inviteLimiter = limiter(15, 30, 'Слишком много запросов. Попробуйте позже');

/** Обновление токена и смена пароля. */
export const authLimiter = limiter(15, 300, 'Слишком много запросов. Попробуйте позже');
