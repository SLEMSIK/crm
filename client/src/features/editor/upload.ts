import { fileRulesSnapshot } from '@/hooks/useSettings';
import { toast } from 'sonner';
import { fileExtension, type FileDto } from '@crm/shared';
import { filesApi } from '@/api';
import { getErrorMessage } from '@/lib/errors';

/** Картинки, которые браузер умеет показать прямо в тексте. */
const INLINE_IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

export const isInlineImage = (file: FileDto) => INLINE_IMAGE_MIMES.includes(file.mime);

/** Загружает файлы по одному; неподходящие пропускает с понятным сообщением. */
export async function uploadFiles(files: File[]): Promise<FileDto[]> {
  const rules = fileRulesSnapshot();
  const uploaded: FileDto[] = [];
  for (const file of files) {
    if (!rules.extensions.includes(fileExtension(file.name))) {
      toast.error(`«${file.name}»: недопустимый тип файла`);
      continue;
    }
    if (file.size > rules.maxBytes) {
      toast.error(`«${file.name}»: файл больше ${rules.maxMb} МБ`);
      continue;
    }
    try {
      uploaded.push(await filesApi.upload(file));
    } catch (error) {
      toast.error(`«${file.name}»: ${getErrorMessage(error, 'не удалось загрузить')}`);
    }
  }
  return uploaded;
}
