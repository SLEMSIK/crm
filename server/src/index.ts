import { backfillAuditSearch } from './services/auditLog';
import { createServer } from 'node:http';
import { createApp } from './app';
import { env } from './config/env';
import { closeDatabase, runMigrations } from './db';
import { logger } from './lib/logger';
import { closeRealtime, initRealtime } from './realtime/io';
import { startJobs } from './jobs';
import { ensureFirstAdmin } from './services/bootstrap';

runMigrations();

const seed = await ensureFirstAdmin();
if (seed === 'created') logger.info(`Создан первый администратор: ${env.ADMIN_EMAIL}`);
if (seed === 'missing_env') {
  logger.warn('В базе нет пользователей. Задайте ADMIN_EMAIL и ADMIN_PASSWORD в .env');
}

backfillAuditSearch();

const httpServer = createServer(createApp());
// Загрузка файлов до 200 МБ по медленному каналу может идти долго.
httpServer.requestTimeout = 30 * 60_000;
initRealtime(httpServer);

const jobs = startJobs();

httpServer.listen(env.API_PORT, env.HOST, () => {
  logger.info(`Сервер запущен: http://${env.HOST}:${env.API_PORT}`);
});

async function shutdown(signal: string): Promise<void> {
  logger.info(`Получен ${signal}, завершаю работу`);
  for (const job of jobs) void job.stop();
  await closeRealtime();
  httpServer.close(() => {
    closeDatabase();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));
