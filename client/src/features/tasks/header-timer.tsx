import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Square } from 'lucide-react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { taskKeys, timeApi } from '@/api/tasks';
import { getErrorMessage } from '@/lib/errors';
import { formatElapsed, useNow } from './timer-utils';

/** Индикатор активного таймера в шапке: задача, тикающее время, кнопка «Стоп». */
export function HeaderTimer() {
  const queryClient = useQueryClient();
  const timer = useQuery({
    queryKey: taskKeys.timer,
    queryFn: timeApi.active,
    refetchInterval: 60_000,
  });
  const active = timer.data ?? null;
  const now = useNow(1000, Boolean(active));

  const stop = useMutation({
    mutationFn: timeApi.stop,
    onSuccess: () => {
      queryClient.setQueryData(taskKeys.timer, null);
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      toast.success('Таймер остановлен');
    },
    onError: (error) => {
      toast.error(getErrorMessage(error, 'Не удалось остановить таймер'));
      void queryClient.invalidateQueries({ queryKey: taskKeys.timer });
    },
  });

  if (!active) return null;

  return (
    <div className="flex h-9 min-w-0 shrink items-center gap-1 rounded-full bg-accent/15 pl-3 pr-1 text-[13px]">
      <Link
        to={`/tasks/${active.taskId}`}
        className="flex min-w-0 items-center gap-2 rounded-full"
        title={`Таймер идёт: ${active.taskTitle}`}
      >
        <span className="relative flex size-2 shrink-0" aria-hidden>
          <span className="absolute inline-flex size-full animate-ping rounded-full bg-accent opacity-60 motion-reduce:animate-none" />
          <span className="relative inline-flex size-2 rounded-full bg-accent" />
        </span>
        <span className="hidden max-w-40 truncate font-medium lg:inline">{active.taskTitle}</span>
        <span className="font-semibold tabular-nums text-accent-text" role="timer">
          {formatElapsed(now - new Date(active.start).getTime())}
        </span>
      </Link>
      <button
        type="button"
        className="flex size-7 shrink-0 items-center justify-center rounded-full text-danger-text transition hover:bg-danger/15 disabled:opacity-50"
        aria-label={`Остановить таймер по задаче «${active.taskTitle}»`}
        title="Остановить таймер"
        disabled={stop.isPending}
        onClick={() => stop.mutate()}
      >
        <Square className="size-3.5 fill-current" aria-hidden />
      </button>
    </div>
  );
}
