import { Router } from 'express';
import { eq } from 'drizzle-orm';
import { setAvatarSchema, updateProfileSchema, type UserDto } from '@crm/shared';
import { db } from '../db';
import { users } from '../db/schema';
import { buildSearchText, findUserWithDepartment, toUserDto } from '../lib/dto';
import { badRequest, forbidden, notFound, parse } from '../lib/errors';
import { currentUser } from '../middleware/auth';
import { audit, diffChanges } from '../services/audit';
import { attachFile, deleteFile, findFile } from '../services/files';

export const profileRouter = Router();

const AVATAR_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

function respond(userId: string): UserDto {
  const user = findUserWithDepartment(userId);
  if (!user) throw notFound('Пользователь не найден');
  return toUserDto(user);
}

async function removeAvatarFile(fileId: string | null): Promise<void> {
  if (!fileId) return;
  const file = findFile(fileId);
  if (file) await deleteFile(file);
}

profileRouter.get('/', (req, res) => {
  res.json(respond(currentUser(req).id));
});

profileRouter.patch('/', (req, res) => {
  const user = currentUser(req);
  const input = parse(updateProfileSchema, req.body);

  const changes = diffChanges(user, input, [
    'lastName',
    'firstName',
    'middleName',
    'phone',
    'theme',
    'tasksView',
  ]);
  if (Object.keys(changes).length > 0) {
    db.update(users)
      .set({ ...input, searchText: buildSearchText({ ...user, ...input }) })
      .where(eq(users.id, user.id))
      .run();

    // Смена темы и вида задач — не значимое действие, в журнал не пишем.
    const { theme: _theme, tasksView: _tasksView, ...significant } = changes;
    if (Object.keys(significant).length > 0) {
      audit({
        req,
        action: 'update',
        entityType: 'user',
        entityId: user.id,
        summary: `Пользователь изменил свой профиль: ${user.email}`,
        changes: significant,
      });
    }
  }

  res.json(respond(user.id));
});

profileRouter.put('/avatar', async (req, res) => {
  const user = currentUser(req);
  const { fileId } = parse(setAvatarSchema, req.body);

  const file = findFile(fileId);
  if (!file) throw notFound('Файл не найден');
  if (file.uploadedById !== user.id || file.ownerType) throw forbidden('Нет доступа к файлу');
  if (!AVATAR_MIMES.includes(file.mime)) {
    throw badRequest('Аватар должен быть изображением JPG, PNG или WebP');
  }

  attachFile(file.id, 'avatar', user.id);
  db.update(users).set({ avatarFileId: file.id }).where(eq(users.id, user.id)).run();
  await removeAvatarFile(user.avatarFileId);

  res.json(respond(user.id));
});

profileRouter.delete('/avatar', async (req, res) => {
  const user = currentUser(req);
  db.update(users).set({ avatarFileId: null }).where(eq(users.id, user.id)).run();
  await removeAvatarFile(user.avatarFileId);
  res.json(respond(user.id));
});
