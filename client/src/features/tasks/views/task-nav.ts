import { useCallback } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';

/** Переход к карточке задачи с сохранением текущих фильтров в адресе. */
export function useOpenTask(): (taskId: string) => void {
  const navigate = useNavigate();
  const { search } = useLocation();
  return useCallback(
    (taskId: string) => navigate({ pathname: `/tasks/${taskId}`, search }),
    [navigate, search],
  );
}

export async function copyTaskLink(taskId: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(`${window.location.origin}/tasks/${taskId}`);
    toast.success('Ссылка скопирована');
  } catch {
    toast.error('Не удалось скопировать ссылку');
  }
}
