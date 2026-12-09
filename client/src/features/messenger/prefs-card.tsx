import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import type { MessengerPrefs, UserDto } from '@crm/shared';
import { notificationsApi } from '@/api/system';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/glass';
import { Switch } from '@/components/ui/switch';
import { playNotificationSound } from '@/features/notifications/alerts';
import { useSetCurrentUser } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';

const ROWS: { key: keyof MessengerPrefs; label: string; hint: string }[] = [
  {
    key: 'sound',
    label: 'Звук новых сообщений',
    hint: 'Короткий сигнал, когда приходит сообщение в чат',
  },
  {
    key: 'preview',
    label: 'Показывать текст сообщения в уведомлении',
    hint: 'Если выключить, в уведомлении будет только «Новое сообщение»',
  },
  {
    key: 'groups',
    label: 'Уведомлять о сообщениях в группах и каналах',
    hint: 'Личные чаты уведомляют всегда, пока у чата не выключен звук',
  },
];

/** Раздел «Мессенджер» личного кабинета: каждое переключение сохраняется сразу. */
export function MessengerPrefsCard({ user }: { user: UserDto }) {
  const setCurrentUser = useSetCurrentUser();
  const prefs = user.notificationPrefs.messenger;

  const save = useMutation({
    mutationFn: (input: Partial<MessengerPrefs>) =>
      notificationsApi.updatePrefs({ messenger: input }),
    onSuccess: (updated) => setCurrentUser(updated),
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось сохранить настройку')),
  });

  return (
    <Card>
      <CardHeader>
        <CardTitle>Мессенджер</CardTitle>
        <CardDescription>Как сообщать о новых сообщениях в чатах</CardDescription>
      </CardHeader>
      <div className="divide-y divide-border/10">
        {ROWS.map((row) => (
          <div key={row.key} className="flex items-center justify-between gap-4 py-2.5">
            <label htmlFor={`messenger-${row.key}`} className="min-w-0 cursor-pointer">
              <span className="block text-sm font-medium">{row.label}</span>
              <span className="mt-0.5 block text-[13px] text-muted-foreground">{row.hint}</span>
            </label>
            <Switch
              id={`messenger-${row.key}`}
              checked={prefs[row.key]}
              disabled={save.isPending}
              onCheckedChange={(checked) => {
                if (row.key === 'sound' && checked) playNotificationSound();
                save.mutate({ [row.key]: checked });
              }}
            />
          </div>
        ))}
      </div>
      <p className="mt-3 border-t pt-3 text-[13px] text-muted-foreground">
        Упоминания и ответы на ваши сообщения приходят всегда — в том числе из чатов без звука.
      </p>
    </Card>
  );
}
