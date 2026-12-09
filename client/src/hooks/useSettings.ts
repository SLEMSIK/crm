import { useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  DEFAULT_SETTINGS,
  TASK_PRIORITIES,
  fileExtension,
  type ClientSettings,
  type PublicSettings,
  type TaskPriority,
} from '@crm/shared';
import { settingsApi, settingsKeys } from '@/api/system';
import { queryClient } from '@/lib/queryClient';

const FALLBACK: ClientSettings = {
  general: DEFAULT_SETTINGS.general,
  tasks: DEFAULT_SETTINGS.tasks,
  files: DEFAULT_SETTINGS.files,
};

const SETTINGS_STALE_MS = 5 * 60_000;

/** Настройки системы для интерфейса. До загрузки — значения по умолчанию. */
export function useSettings(): ClientSettings {
  const query = useQuery({
    queryKey: settingsKeys.client,
    queryFn: settingsApi.client,
    staleTime: SETTINGS_STALE_MS,
  });
  return query.data ?? FALLBACK;
}

/** Настройки вне компонентов (загрузчики файлов): что есть в кеше или значения по умолчанию. */
export function settingsSnapshot(): ClientSettings {
  return queryClient.getQueryData<ClientSettings>(settingsKeys.client) ?? FALLBACK;
}

const PUBLIC_FALLBACK: PublicSettings = {
  companyName: DEFAULT_SETTINGS.general.companyName,
  hasLogo: false,
  logoVersion: null,
};

/** Название компании и логотип — доступны и без входа. */
export function usePublicSettings(): PublicSettings {
  const query = useQuery({
    queryKey: settingsKeys.public,
    queryFn: settingsApi.public,
    staleTime: SETTINGS_STALE_MS,
    retry: false,
  });
  return query.data ?? PUBLIC_FALLBACK;
}

/** Подписи уровней важности из настроек. */
export function usePriorityLabels(): Record<TaskPriority, string> {
  const { priorities } = useSettings().tasks;
  return useMemo(
    () =>
      Object.fromEntries(
        TASK_PRIORITIES.map((priority) => [priority, priorities[priority].label]),
      ) as Record<TaskPriority, string>,
    [priorities],
  );
}

export interface FileRules {
  extensions: string[];
  maxMb: number;
  maxBytes: number;
  /** Значение атрибута accept для <input type="file">; undefined — любые файлы. */
  accept: string | undefined;
  /** Подходит ли файл по типу. */
  allows: (fileName: string) => boolean;
  /** Подпись для зоны загрузки: «pdf, jpg — до 200 МБ» или «Любые файлы — до 200 МБ». */
  hint: string;
}

const toRules = (files: ClientSettings['files']): FileRules => ({
  extensions: files.allowedExtensions,
  maxMb: files.maxSizeMb,
  maxBytes: files.maxSizeMb * 1024 * 1024,
  accept: files.anyType
    ? undefined
    : files.allowedExtensions.map((extension) => `.${extension}`).join(','),
  allows: (fileName) => files.anyType || files.allowedExtensions.includes(fileExtension(fileName)),
  hint: `${files.anyType ? 'Любые файлы' : files.allowedExtensions.join(', ')} — до ${files.maxSizeMb} МБ`,
});

/** Ограничения на загружаемые файлы из настроек. */
export function useFileRules(): FileRules {
  const { files } = useSettings();
  return useMemo(() => toRules(files), [files]);
}

export const fileRulesSnapshot = (): FileRules => toRules(settingsSnapshot().files);

/**
 * Применяет настройки ко всему интерфейсу: цвета важности — через CSS-переменные
 * (--priority-<уровень>), название компании — в заголовок вкладки.
 */
export function useApplySettings(): void {
  const settings = useSettings();
  const { priorities } = settings.tasks;
  const { companyName } = settings.general;

  useEffect(() => {
    const root = document.documentElement;
    for (const priority of TASK_PRIORITIES) {
      root.style.setProperty(
        `--priority-${priority}`,
        `var(--event-${priorities[priority].color})`,
      );
    }
  }, [priorities]);

  useEffect(() => {
    document.title = companyName;
  }, [companyName]);
}
