import type { ZodType, ZodTypeDef } from 'zod';

export class AppError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const badRequest = (message: string, fields?: Record<string, string>) =>
  new AppError(400, 'bad_request', message, fields);

export const unauthorized = (message = 'Требуется вход в систему', code = 'unauthorized') =>
  new AppError(401, code, message);

export const forbidden = (message = 'Недостаточно прав') => new AppError(403, 'forbidden', message);

export const notFound = (message = 'Не найдено') => new AppError(404, 'not_found', message);

export const conflict = (message: string, fields?: Record<string, string>) =>
  new AppError(409, 'conflict', message, fields);

/** Разбирает входные данные по zod-схеме; при ошибке — 400 с сообщениями по полям. */
export function parse<Output, Input>(
  schema: ZodType<Output, ZodTypeDef, Input>,
  data: unknown,
): Output {
  const result = schema.safeParse(data);
  if (result.success) return result.data;

  const fields: Record<string, string> = {};
  for (const issue of result.error.issues) {
    const key = issue.path.join('.') || '_';
    fields[key] ??= issue.message;
  }
  throw new AppError(400, 'validation_error', 'Проверьте правильность заполнения полей', fields);
}
