import { Router } from 'express';
import { PREVIEWABLE_MIMES, VOICE_MIMES, idSchema } from '@crm/shared';
import { toFileDto } from '../lib/dto';
import { AppError, badRequest, forbidden, notFound, parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import { audit } from '../services/audit';
import {
  absoluteFilePath,
  canAccessFile,
  deleteFile,
  findFile,
  storeUploadedFile,
  upload,
} from '../services/files';

export const filesRouter = Router();

function loadFile(rawId: unknown, user: ReturnType<typeof currentUser>, level: 'read' | 'delete') {
  const file = findFile(parse(idSchema, rawId));
  if (!file) throw notFound('Файл не найден');
  if (!canAccessFile(user, file, level)) throw forbidden('Нет доступа к файлу');
  return file;
}

const contentDisposition = (type: 'inline' | 'attachment', name: string) =>
  `${type}; filename*=UTF-8''${encodeURIComponent(name)}`;

filesRouter.post('/', upload.single('file'), async (req, res) => {
  if (!req.file) throw badRequest('Файл не передан');
  const file = await storeUploadedFile(req.file, currentUser(req).id);
  res.status(201).json(toFileDto(file));
});

filesRouter.get('/:id/download', (req, res) => {
  const file = loadFile(req.params.id, currentUser(req), 'read');
  res.sendFile(absoluteFilePath(file), {
    headers: {
      'Content-Type': file.mime,
      'Content-Disposition': contentDisposition('attachment', file.originalName),
      'Cache-Control': 'private, no-store',
    },
  });
});

filesRouter.get('/:id/preview', (req, res) => {
  const file = loadFile(req.params.id, currentUser(req), 'read');
  const playable = (VOICE_MIMES as readonly string[]).includes(file.mime);
  if (!PREVIEWABLE_MIMES.includes(file.mime) && !playable) {
    throw new AppError(415, 'preview_unavailable', 'Предпросмотр для этого типа недоступен');
  }
  res.sendFile(absoluteFilePath(file), {
    headers: {
      'Content-Type': file.mime,
      'Content-Disposition': contentDisposition('inline', file.originalName),
      // Файл по id неизменяем, но доступ к нему может быть отозван.
      'Cache-Control': 'private, max-age=300',
    },
  });
});

filesRouter.delete('/:id', async (req, res) => {
  const file = loadFile(req.params.id, currentUser(req), 'delete');
  await deleteFile(file);
  audit({
    req,
    action: 'delete',
    entityType: 'file',
    entityId: file.id,
    summary: `Удалён файл «${file.originalName}»`,
  });
  res.status(204).end();
});
