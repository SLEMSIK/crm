import type { NextFunction, Request, Response } from 'express';
import multer from 'multer';
import type { ApiErrorBody } from '@crm/shared';
import { env } from '../config/env';
import { AppError } from '../lib/errors';
import { logger } from '../lib/logger';

export function notFoundHandler(_req: Request, res: Response): void {
  const body: ApiErrorBody = { error: { code: 'not_found', message: 'Адрес не найден' } };
  res.status(404).json(body);
}

function toAppError(error: unknown): AppError | null {
  if (error instanceof AppError) return error;

  if (error instanceof multer.MulterError) {
    if (error.code === 'LIMIT_FILE_SIZE') {
      return new AppError(
        413,
        'file_too_large',
        `Файл слишком большой. Максимум — ${env.MAX_FILE_SIZE_MB} МБ`,
      );
    }
    return new AppError(400, 'upload_error', 'Не удалось загрузить файл');
  }

  if (error instanceof SyntaxError && 'body' in error) {
    return new AppError(400, 'bad_json', 'Некорректный формат запроса');
  }

  if (typeof error === 'object' && error !== null && 'type' in error) {
    if (error.type === 'entity.too.large') {
      return new AppError(413, 'payload_too_large', 'Слишком большой запрос');
    }
  }

  return null;
}

/** Единый формат ответа об ошибке: { error: { code, message, fields? } }. */
export function errorHandler(
  error: unknown,
  req: Request,
  res: Response,
  _next: NextFunction,
): void {
  const appError = toAppError(error);

  if (!appError) {
    logger.error({ err: error, method: req.method, url: req.originalUrl }, 'Необработанная ошибка');
  }

  const status = appError?.status ?? 500;
  const body: ApiErrorBody = {
    error: {
      code: appError?.code ?? 'internal_error',
      message: appError?.message ?? 'Внутренняя ошибка сервера. Попробуйте позже',
      ...(appError?.fields ? { fields: appError.fields } : {}),
    },
  };

  if (res.headersSent) {
    res.end();
    return;
  }
  res.status(status).json(body);
}
