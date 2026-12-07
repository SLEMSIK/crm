import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { drizzle } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import { env } from '../config/env';
import * as schema from './schema';

fs.mkdirSync(path.dirname(env.DATABASE_PATH), { recursive: true });

export const sqlite = new Database(env.DATABASE_PATH);
sqlite.pragma('journal_mode = WAL');
sqlite.pragma('foreign_keys = ON');
sqlite.pragma('synchronous = NORMAL');
sqlite.pragma('busy_timeout = 5000');

export const db = drizzle(sqlite, { schema });

/** Применяет миграции из server/drizzle. Вызывается при старте сервера и в скриптах. */
export function runMigrations(): void {
  migrate(db, { migrationsFolder: path.resolve(import.meta.dirname, '../../drizzle') });
}

export function closeDatabase(): void {
  sqlite.close();
}

export { schema };
