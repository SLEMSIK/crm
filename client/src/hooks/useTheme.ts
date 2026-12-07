import { useEffect } from 'react';
import { useMutation } from '@tanstack/react-query';
import type { Theme } from '@crm/shared';
import { profileApi } from '@/api';
import { useUiStore } from '@/stores/ui';
import { useAuth, useSetCurrentUser } from './useAuth';

const DARK_QUERY = '(prefers-color-scheme: dark)';

/** Применяет тему к <html> и следит за системной в режиме «Как в системе». */
export function useApplyTheme(): void {
  const theme = useUiStore((state) => state.theme);
  const setTheme = useUiStore((state) => state.setTheme);
  const { user } = useAuth();
  const userTheme = user?.theme;

  // Тема, сохранённая у пользователя, главнее локальной
  useEffect(() => {
    if (userTheme) setTheme(userTheme);
  }, [userTheme, setTheme]);

  useEffect(() => {
    const media = window.matchMedia(DARK_QUERY);
    const apply = () => {
      const dark = theme === 'dark' || (theme === 'system' && media.matches);
      document.documentElement.classList.toggle('dark', dark);
    };
    apply();
    if (theme !== 'system') return;
    media.addEventListener('change', apply);
    return () => media.removeEventListener('change', apply);
  }, [theme]);
}

/** Текущая тема и её смена с сохранением у пользователя. */
export function useTheme() {
  const theme = useUiStore((state) => state.theme);
  const setLocal = useUiStore((state) => state.setTheme);
  const { user } = useAuth();
  const setCurrentUser = useSetCurrentUser();

  const mutation = useMutation({
    mutationFn: (next: Theme) => profileApi.update({ theme: next }),
    onSuccess: (updated) => setCurrentUser(updated),
  });

  const setTheme = (next: Theme) => {
    setLocal(next);
    if (user) mutation.mutate(next);
  };

  return { theme, setTheme };
}
