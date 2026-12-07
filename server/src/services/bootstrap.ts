import { count } from 'drizzle-orm';
import { env } from '../config/env';
import { db } from '../db';
import { users } from '../db/schema';
import { hashPassword } from '../lib/crypto';
import { buildSearchText } from '../lib/dto';
import { audit } from './audit';

export type SeedResult = 'created' | 'skipped' | 'missing_env';

/** Создаёт первого администратора из .env, если в базе нет ни одного пользователя. */
export async function ensureFirstAdmin(): Promise<SeedResult> {
  const total = db.select({ value: count() }).from(users).get()?.value ?? 0;
  if (total > 0) return 'skipped';
  if (!env.ADMIN_EMAIL || !env.ADMIN_PASSWORD) return 'missing_env';

  const email = env.ADMIN_EMAIL.trim().toLowerCase();
  const admin = db
    .insert(users)
    .values({
      email,
      passwordHash: await hashPassword(env.ADMIN_PASSWORD),
      role: 'admin',
      firstName: 'Администратор',
      searchText: buildSearchText({
        lastName: '',
        firstName: 'Администратор',
        middleName: '',
        email,
      }),
    })
    .returning()
    .get();

  audit({
    actorId: null,
    action: 'create',
    entityType: 'user',
    entityId: admin.id,
    summary: `Создан первый администратор: ${admin.email}`,
  });
  return 'created';
}
