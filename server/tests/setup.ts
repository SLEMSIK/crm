import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll } from 'vitest';

/**
 * Окружение тестов: отдельная временная база и каталог загрузок на каждый файл.
 * Переменные задаются до импорта модулей сервера — config/env читает их при загрузке.
 */
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-test-'));

Object.assign(process.env, {
  NODE_ENV: 'test',
  HOST: '127.0.0.1',
  CLIENT_URL: 'http://localhost:5173',
  DATABASE_PATH: path.join(tempDir, 'crm.sqlite'),
  UPLOAD_DIR: path.join(tempDir, 'uploads'),
  JWT_ACCESS_SECRET: 'test-secret-test-secret-test-secret-0123456789',
  ADMIN_EMAIL: 'admin@test.local',
  ADMIN_PASSWORD: 'Admin-test-2026',
});

afterAll(async () => {
  const { closeDatabase } = await import('../src/db');
  closeDatabase();
  fs.rmSync(tempDir, { recursive: true, force: true });
});
