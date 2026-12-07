import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileTypeFromFile } from 'file-type';
import multer from 'multer';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { ALLOWED_FILE_EXTENSIONS, ALLOWED_FILE_TYPES, fileExtension } from '@crm/shared';
import { env } from '../config/env';
import { db } from '../db';
import { files, type FileRow, type UserRow } from '../db/schema';
import { AppError, badRequest } from '../lib/errors';
import { logger } from '../lib/logger';

const TMP_DIR = path.join(env.UPLOAD_DIR, 'tmp');
fs.mkdirSync(TMP_DIR, { recursive: true });

const OOXML_FALLBACK = 'application/zip';
const LEGACY_OFFICE = 'application/x-cfb';

/** Какие сигнатуры допустимы для каждого расширения. */
const SIGNATURES: Record<string, readonly string[]> = {
  pdf: ['application/pdf'],
  jpg: ['image/jpeg'],
  jpeg: ['image/jpeg'],
  png: ['image/png'],
  webp: ['image/webp'],
  heic: ['image/heic', 'image/heif'],
  doc: [LEGACY_OFFICE],
  xls: [LEGACY_OFFICE],
  docx: [ALLOWED_FILE_TYPES.docx ?? '', OOXML_FALLBACK],
  xlsx: [ALLOWED_FILE_TYPES.xlsx ?? '', OOXML_FALLBACK],
};

export const upload = multer({
  storage: multer.diskStorage({
    destination: TMP_DIR,
    filename: (_req, _file, callback) => callback(null, randomUUID()),
  }),
  limits: { fileSize: env.MAX_FILE_SIZE_MB * 1024 * 1024, files: 1 },
  // Имена файлов с кириллицей приходят в UTF-8.
  defParamCharset: 'utf8',
});

type FileLimits = { maxSizeMb: number; allowedExtensions: string[] };
let fileLimits: () => FileLimits = () => ({
  maxSizeMb: env.MAX_FILE_SIZE_MB,
  allowedExtensions: ALLOWED_FILE_EXTENSIONS,
});

/** Настройки подключают сюда действующие ограничения (без циклического импорта). */
export function setFileLimitsProvider(provider: () => FileLimits): void {
  fileLimits = provider;
}

const removeQuietly = (target: string) =>
  fsp.rm(target, { force: true }).catch((error: unknown) => {
    logger.warn({ err: error, target }, 'Не удалось удалить файл');
  });

/**
 * Проверяет загруженный файл (расширение + сигнатура содержимого),
 * переносит в постоянное хранилище и создаёт запись File.
 */
export async function storeUploadedFile(
  file: Express.Multer.File,
  uploadedById: string,
): Promise<FileRow> {
  try {
    const originalName = path.basename(file.originalname).slice(0, 255);
    const extension = fileExtension(originalName);
    const mime = ALLOWED_FILE_TYPES[extension];
    const signatures = SIGNATURES[extension];
    // Лимит и список типов задаются в настройках системы и действуют сразу.
    const { maxSizeMb, allowedExtensions } = fileLimits();

    if (!mime || !signatures || !allowedExtensions.includes(extension)) {
      throw new AppError(
        415,
        'file_type_not_allowed',
        `Недопустимый тип файла. Разрешены: ${allowedExtensions.join(', ')}`,
      );
    }
    if (file.size > maxSizeMb * 1024 * 1024) {
      throw new AppError(413, 'file_too_large', `Файл больше ${maxSizeMb} МБ`);
    }

    const detected = await fileTypeFromFile(file.path);
    if (!detected || !signatures.includes(detected.mime)) {
      throw new AppError(
        415,
        'file_signature_mismatch',
        'Содержимое файла не соответствует его расширению',
      );
    }

    const now = new Date();
    const folder = path.join(
      String(now.getFullYear()),
      String(now.getMonth() + 1).padStart(2, '0'),
    );
    const relativePath = path.join(folder, `${randomUUID()}.${extension}`);
    await fsp.mkdir(path.join(env.UPLOAD_DIR, folder), { recursive: true });
    await fsp.rename(file.path, path.join(env.UPLOAD_DIR, relativePath));

    return db
      .insert(files)
      .values({ originalName, mime, size: file.size, path: relativePath, uploadedById })
      .returning()
      .get();
  } catch (error) {
    await removeQuietly(file.path);
    throw error;
  }
}

export function findFile(id: string): FileRow | undefined {
  return db.select().from(files).where(eq(files.id, id)).get();
}

export function absoluteFilePath(file: FileRow): string {
  const resolved = path.resolve(env.UPLOAD_DIR, file.path);
  if (!resolved.startsWith(path.resolve(env.UPLOAD_DIR) + path.sep)) {
    throw badRequest('Некорректный путь к файлу');
  }
  return resolved;
}

export async function deleteFile(file: FileRow): Promise<void> {
  db.delete(files).where(eq(files.id, file.id)).run();
  await removeQuietly(absoluteFilePath(file));
}

/**
 * Удаляет файлы, которые загрузили, но так и не прикрепили (форму закрыли без
 * сохранения). Сутки запаса — чтобы не задеть ещё открытые формы.
 */
export async function purgeOrphanFiles(now = new Date()): Promise<number> {
  const before = new Date(now.getTime() - 24 * 3_600_000);
  const rows = db
    .select()
    .from(files)
    .where(and(isNull(files.ownerType), lt(files.createdAt, before)))
    .all();
  for (const file of rows) await deleteFile(file);
  return rows.length;
}

/** Привязывает файл к объекту: с этого момента права на файл = права на объект. */
export function attachFile(fileId: string, ownerType: string, ownerId: string): void {
  db.update(files).set({ ownerType, ownerId }).where(eq(files.id, fileId)).run();
}

// ───── Права доступа ─────

type AccessLevel = 'read' | 'delete';
type AccessResolver = (user: UserRow, ownerId: string, level: AccessLevel) => boolean;

const accessResolvers = new Map<string, AccessResolver>();

/**
 * Модули (задачи, заявки, …) регистрируют здесь проверку прав на свои вложения.
 * Файл без зарегистрированной проверки недоступен никому, кроме admin.
 */
export function registerFileAccess(ownerType: string, resolver: AccessResolver): void {
  accessResolvers.set(ownerType, resolver);
}

export function canAccessFile(user: UserRow, file: FileRow, level: AccessLevel): boolean {
  if (user.role === 'admin') return true;
  // Ещё не прикреплённый файл виден только загрузившему.
  if (!file.ownerType || !file.ownerId) return file.uploadedById === user.id;
  return accessResolvers.get(file.ownerType)?.(user, file.ownerId, level) ?? false;
}

// Аватары видны всем авторизованным; удалить может только владелец.
registerFileAccess('avatar', (user, ownerId, level) => level === 'read' || ownerId === user.id);
