import fsp from 'node:fs/promises';
import type { Request } from 'express';
import type { z } from 'zod';
import { and, eq, inArray, sql } from 'drizzle-orm';
import {
  CURRENCIES,
  DEFAULT_SETTINGS,
  PRIORITY_COLOR_LABELS,
  SETTINGS_SECTIONS,
  SETTINGS_TIMEZONE_LABELS,
  SOCKET_EVENTS,
  TASK_PRIORITIES,
  WEEKDAY_SHORT_LABELS,
  fullName,
  settingsSchemas,
  type ClientSettings,
  type PublicSettings,
  type SettingsChangedEvent,
  type SettingsSection,
  type StorageUsageDto,
  type SystemSettings,
} from '@crm/shared';
import { env } from '../config/env';
import { db } from '../db';
import { files, settings, users, type AuditChanges, type UserRow } from '../db/schema';
import { badRequest, forbidden, notFound, parse } from '../lib/errors';
import { emitToAll } from '../realtime/io';
import { audit } from './audit';
import {
  attachFile,
  deleteFile,
  findFile,
  registerFileAccess,
  setFileLimitsProvider,
} from './files';

const LOGO_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

let cache: SystemSettings | null = null;

function load(): SystemSettings {
  const stored = new Map(
    db
      .select()
      .from(settings)
      .all()
      .map((row) => [row.section, row.value]),
  );
  const result = structuredClone(DEFAULT_SETTINGS);
  for (const section of SETTINGS_SECTIONS) {
    const value = stored.get(section);
    if (!value) continue;
    // Сохранённое значение могло устареть относительно схемы — тогда берём значения по умолчанию.
    const checked = settingsSchemas[section].safeParse({ ...DEFAULT_SETTINGS[section], ...value });
    if (checked.success) Object.assign(result[section], checked.data);
  }
  return result;
}

/** Действующие настройки. Читаются из кеша; кеш сбрасывается при изменении. */
export function getSettings(): SystemSettings {
  cache ??= load();
  return cache;
}

export function getClientSettings(): ClientSettings {
  const current = getSettings();
  return {
    general: current.general,
    tasks: current.tasks,
    payments: {
      currencies: current.payments.currencies,
      vatRates: current.payments.vatRates,
    },
    files: current.files,
  };
}

export function getPublicSettings(): PublicSettings {
  const { companyName, logoFileId } = getSettings().general;
  return { companyName, hasLogo: logoFileId !== null, logoVersion: logoFileId };
}

// ───── Журнал: изменения в понятном виде ─────

const list = (values: readonly (string | number)[]) => (values.length ? values.join(', ') : '—');

function userNames(ids: string[]): string {
  if (ids.length === 0) return '—';
  const rows = db.select().from(users).where(inArray(users.id, ids)).all();
  return rows.map((row) => fullName(row)).join(', ') || '—';
}

/** Раздел настроек как набор «подпись → значение» для журнала. */
function describe<S extends SettingsSection>(
  section: S,
  value: SystemSettings[S],
): Record<string, string> {
  switch (section) {
    case 'general': {
      const v = value as SystemSettings['general'];
      return {
        'Название компании': v.companyName,
        Логотип: v.logoFileId ? 'загружен' : 'нет',
        'Часовой пояс': SETTINGS_TIMEZONE_LABELS[v.timezone],
      };
    }
    case 'tasks': {
      const v = value as SystemSettings['tasks'];
      return {
        ...Object.fromEntries(
          TASK_PRIORITIES.map((key, index) => [
            `Важность ${index + 1}`,
            `${v.priorities[key].label} (${PRIORITY_COLOR_LABELS[v.priorities[key].color].toLowerCase()})`,
          ]),
        ),
        'Время срока по умолчанию': v.defaultDeadlineTime,
        'Рабочие дни': list(v.workDays.map((day) => WEEKDAY_SHORT_LABELS[day - 1] ?? String(day))),
      };
    }
    case 'payments': {
      const v = value as SystemSettings['payments'];
      const recipients = [
        v.newRequestRecipients.departmentHead ? 'руководитель отдела' : '',
        v.newRequestRecipients.admins ? 'все администраторы' : '',
        v.newRequestRecipients.userIds.length ? userNames(v.newRequestRecipients.userIds) : '',
      ].filter(Boolean);
      return {
        Валюты: list(v.currencies),
        'Ставки НДС': list(v.vatRates.map((rate) => `${rate}%`)),
        'Уведомления о новых заявках': list(recipients),
      };
    }
    case 'files': {
      const v = value as SystemSettings['files'];
      return {
        'Максимальный размер файла': `${v.maxSizeMb} МБ`,
        'Разрешённые типы': list(v.allowedExtensions),
      };
    }
    case 'audit': {
      const v = value as SystemSettings['audit'];
      return { 'Срок хранения журнала': `${v.retentionDays} дн.` };
    }
  }
  return {};
}

const SECTION_LABELS: Record<SettingsSection, string> = {
  general: 'Общие',
  tasks: 'Задачи',
  payments: 'Оплата счетов',
  files: 'Файлы',
  audit: 'Журнал',
};

// ───── Изменение ─────

export async function updateSettings<S extends SettingsSection>(
  actor: UserRow,
  section: S,
  input: unknown,
  req?: Request,
): Promise<SystemSettings> {
  if (actor.role !== 'admin') throw forbidden();
  const current = getSettings();
  const schema = settingsSchemas[section] as unknown as z.ZodType<
    SystemSettings[S],
    z.ZodTypeDef,
    unknown
  >;
  const next = parse(schema, input);
  let staleLogoId: string | null = null;

  if (section === 'general') {
    const before = current.general;
    const after = next as SystemSettings['general'];
    if (after.logoFileId !== before.logoFileId) {
      if (after.logoFileId) {
        const file = findFile(after.logoFileId);
        if (!file) throw notFound('Файл логотипа не найден');
        if (file.uploadedById !== actor.id || file.ownerType) {
          throw forbidden('Нет доступа к файлу');
        }
        if (!LOGO_MIMES.includes(file.mime)) {
          throw badRequest('Логотип должен быть изображением JPG, PNG или WebP', {
            logoFileId: 'Загрузите JPG, PNG или WebP',
          });
        }
        attachFile(file.id, 'settings', 'logo');
      }
      staleLogoId = before.logoFileId;
    }
  }
  if (section === 'payments') {
    const after = next as SystemSettings['payments'];
    const ids = after.newRequestRecipients.userIds;
    if (ids.length > 0) {
      const found = db
        .select({ id: users.id })
        .from(users)
        .where(and(inArray(users.id, ids), eq(users.status, 'active')))
        .all();
      if (found.length !== new Set(ids).size) {
        throw badRequest('Среди получателей есть заблокированные или удалённые пользователи', {
          'newRequestRecipients.userIds': 'Проверьте список получателей',
        });
      }
    }
    const { departmentHead, admins } = after.newRequestRecipients;
    if (!departmentHead && !admins && ids.length === 0) {
      throw badRequest('Выберите, кому слать уведомления о новых заявках', {
        newRequestRecipients: 'Выберите хотя бы одного получателя',
      });
    }
    // Валюты в настройках всегда идут в порядке справочника.
    after.currencies = CURRENCIES.filter((item) => after.currencies.includes(item));
  }

  const was = describe(section, current[section]);
  const now = describe(section, next);
  const changes: AuditChanges = {};
  for (const key of Object.keys(now)) {
    if (was[key] !== now[key]) changes[key] = { from: was[key] ?? '—', to: now[key] ?? '—' };
  }

  db.insert(settings)
    .values({
      section,
      value: next as Record<string, unknown>,
      updatedAt: new Date(),
      updatedById: actor.id,
    })
    .onConflictDoUpdate({
      target: settings.section,
      set: { value: next as Record<string, unknown>, updatedAt: new Date(), updatedById: actor.id },
    })
    .run();
  cache = null;

  if (staleLogoId) {
    const stale = findFile(staleLogoId);
    if (stale) await deleteFile(stale);
  }

  if (Object.keys(changes).length > 0) {
    audit({
      req,
      actorId: actor.id,
      action: 'update',
      entityType: 'settings',
      entityId: section,
      summary: `Изменены настройки: ${SECTION_LABELS[section]}`,
      changes,
    });
    const payload: SettingsChangedEvent = { section };
    emitToAll(SOCKET_EVENTS.settingsChanged, payload);
  }
  return getSettings();
}

// ───── Файлы ─────

setFileLimitsProvider(() => {
  const { maxSizeMb, allowedExtensions } = getSettings().files;
  return { maxSizeMb: Math.min(maxSizeMb, env.MAX_FILE_SIZE_MB), allowedExtensions };
});

// Логотип виден всем; заменить его можно только через настройки.
registerFileAccess('settings', (_user, _ownerId, level) => level === 'read');

export async function getStorageUsage(): Promise<StorageUsageDto> {
  const row = db
    .select({
      filesCount: sql<number>`COUNT(*)`,
      usedBytes: sql<number>`COALESCE(SUM(${files.size}), 0)`,
    })
    .from(files)
    .get();
  let freeBytes: number | null = null;
  let totalBytes: number | null = null;
  try {
    const stats = await fsp.statfs(env.UPLOAD_DIR);
    freeBytes = stats.bavail * stats.bsize;
    totalBytes = stats.blocks * stats.bsize;
  } catch {
    // Файловая система не отдаёт статистику — показываем только занятое.
  }
  return {
    filesCount: row?.filesCount ?? 0,
    usedBytes: row?.usedBytes ?? 0,
    freeBytes,
    totalBytes,
  };
}
