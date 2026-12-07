import { env } from '../config/env';
import { closeDatabase, runMigrations } from '../db';
import { ensureFirstAdmin } from '../services/bootstrap';

runMigrations();
const result = await ensureFirstAdmin();

const messages = {
  created: `Администратор ${env.ADMIN_EMAIL ?? ''} создан.`,
  skipped: 'В базе уже есть пользователи — администратор не создавался.',
  missing_env: 'Не заданы ADMIN_EMAIL и ADMIN_PASSWORD в .env — администратор не создан.',
} as const;

process.stdout.write(`${messages[result]}\n`);
closeDatabase();
process.exit(result === 'missing_env' ? 1 : 0);
