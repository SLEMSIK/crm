import path from 'node:path';
import { z } from 'zod';
import { MAX_FILE_SIZE_MB } from '@crm/shared';

/** Корень монорепозитория: относительные пути из .env считаются от него. */
export const ROOT_DIR = path.resolve(import.meta.dirname, '../../..');

const emptyAsUnset = (value: unknown) => (value === '' ? undefined : value);

const schema = z.object({
  NODE_ENV: z.enum(['development', 'production', 'test']).default('development'),
  HOST: z.string().default('127.0.0.1'),
  API_PORT: z.coerce.number().int().min(1).max(65535).default(4000),
  CLIENT_URL: z.string().url().default('http://localhost:5173'),
  DATABASE_PATH: z.string().min(1).default('./data/crm.sqlite'),
  UPLOAD_DIR: z.string().min(1).default('./uploads'),
  MAX_FILE_SIZE_MB: z.coerce.number().int().min(1).max(MAX_FILE_SIZE_MB).default(MAX_FILE_SIZE_MB),
  JWT_ACCESS_SECRET: z.string().min(32, 'JWT_ACCESS_SECRET должен быть не короче 32 символов'),
  ACCESS_TOKEN_TTL_MIN: z.coerce.number().int().min(1).max(120).default(15),
  REFRESH_TOKEN_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(30),
  SESSION_TTL_HOURS: z.coerce.number().int().min(1).max(168).default(12),
  // Пустое значение (строка осталась в файле без пароля) — то же, что переменная не задана.
  ADMIN_EMAIL: z.preprocess(emptyAsUnset, z.string().email().optional()),
  ADMIN_PASSWORD: z.preprocess(emptyAsUnset, z.string().min(8).optional()),
});

/** Значения из .env.example, с которыми нельзя запускаться в production. */
const PLACEHOLDER = /^change-me/i;

const productionSchema = schema.superRefine((value, ctx) => {
  if (value.NODE_ENV !== 'production') return;
  const issue = (key: string, message: string) =>
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: [key], message });

  if (!process.env.CLIENT_URL) {
    issue('CLIENT_URL', 'укажите адрес сайта, например https://crm.example.ru');
  }
  if (PLACEHOLDER.test(value.JWT_ACCESS_SECRET)) {
    issue('JWT_ACCESS_SECRET', 'замените значение из примера на случайную строку');
  }
  if (value.ADMIN_PASSWORD && PLACEHOLDER.test(value.ADMIN_PASSWORD)) {
    issue('ADMIN_PASSWORD', 'замените пароль из примера на свой');
  }
  if (!path.isAbsolute(value.DATABASE_PATH) || !path.isAbsolute(value.UPLOAD_DIR)) {
    issue('DATABASE_PATH', 'в production укажите абсолютные пути DATABASE_PATH и UPLOAD_DIR');
  }
});

const parsed = productionSchema.safeParse(process.env);

if (!parsed.success) {
  const lines = parsed.error.issues.map((issue) => `  • ${issue.path.join('.')}: ${issue.message}`);
  process.stderr.write(
    `Ошибка конфигурации. Проверьте файл .env (образец — .env.example):\n${lines.join('\n')}\n`,
  );
  process.exit(1);
}

const resolveFromRoot = (value: string) =>
  path.isAbsolute(value) ? value : path.resolve(ROOT_DIR, value);

export const env = {
  ...parsed.data,
  DATABASE_PATH: resolveFromRoot(parsed.data.DATABASE_PATH),
  UPLOAD_DIR: resolveFromRoot(parsed.data.UPLOAD_DIR),
  isProduction: parsed.data.NODE_ENV === 'production',
};
