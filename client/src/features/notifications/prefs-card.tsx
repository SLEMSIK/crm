import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_HINTS,
  NOTIFICATION_CATEGORY_LABELS,
  type NotificationPrefsInput,
  type UserDto,
} from '@crm/shared';
import { notificationsApi } from '@/api/system';
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/glass';
import { Switch } from '@/components/ui/switch';
import { useSetCurrentUser } from '@/hooks/useAuth';
import { getErrorMessage } from '@/lib/errors';
import {
  browserNotificationPermission,
  browserNotificationsSupported,
  playNotificationSound,
} from './alerts';

interface ToggleRowProps {
  id: string;
  label: string;
  hint?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}

function ToggleRow({ id, label, hint, checked, disabled, onChange }: ToggleRowProps) {
  return (
    <div className="flex items-center justify-between gap-4 py-2.5">
      <label htmlFor={id} className="min-w-0 cursor-pointer">
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="mt-0.5 block text-[13px] text-muted-foreground">{hint}</span>}
      </label>
      <Switch id={id} checked={checked} disabled={disabled} onCheckedChange={onChange} />
    </div>
  );
}

/** Раздел «Уведомления» личного кабинета: каждое переключение сохраняется сразу. */
export function NotificationPrefsCard({ user }: { user: UserDto }) {
  const setCurrentUser = useSetCurrentUser();
  const prefs = user.notificationPrefs;
  const [browserNote, setBrowserNote] = useState<string | null>(null);

  const save = useMutation({
    mutationFn: (input: NotificationPrefsInput) => notificationsApi.updatePrefs(input),
    onSuccess: (updated) => setCurrentUser(updated),
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось сохранить настройку')),
  });

  const toggleBrowser = async (enabled: boolean) => {
    setBrowserNote(null);
    if (!enabled) {
      save.mutate({ browser: false });
      return;
    }
    if (!browserNotificationsSupported()) {
      setBrowserNote('Этот браузер не поддерживает системные уведомления.');
      return;
    }
    const permission =
      Notification.permission === 'default'
        ? await Notification.requestPermission()
        : Notification.permission;
    if (permission === 'granted') {
      save.mutate({ browser: true });
    } else {
      setBrowserNote(
        permission === 'denied'
          ? 'Уведомления запрещены в браузере. Разрешите их для этого сайта в настройках браузера (значок слева от адреса) и включите снова.'
          : 'Разрешение не выдано — уведомления браузера остались выключены.',
      );
    }
  };

  const permission = browserNotificationPermission();
  // Разрешение могли отозвать уже после включения — тогда уведомления не покажутся.
  const revoked = prefs.browser && permission !== 'granted';

  return (
    <Card>
      <CardHeader>
        <CardTitle>Уведомления</CardTitle>
        <CardDescription>Что получать и как о новом сообщать</CardDescription>
      </CardHeader>

      <div className="divide-y divide-border/10">
        {NOTIFICATION_CATEGORIES.map((category) => (
          <ToggleRow
            key={category}
            id={`notify-${category}`}
            label={NOTIFICATION_CATEGORY_LABELS[category]}
            hint={NOTIFICATION_CATEGORY_HINTS[category]}
            checked={prefs.categories[category]}
            disabled={save.isPending}
            onChange={(checked) => save.mutate({ categories: { [category]: checked } })}
          />
        ))}
      </div>

      <div className="mt-4 divide-y divide-border/10 border-t pt-2">
        <ToggleRow
          id="notify-browser"
          label="Браузерные уведомления"
          hint="Всплывающие уведомления системы, когда вкладка CRM не на виду"
          checked={prefs.browser && !revoked}
          disabled={save.isPending}
          onChange={(checked) => void toggleBrowser(checked)}
        />
        {(browserNote || revoked) && (
          <p role="alert" className="py-2 text-[13px] text-warning-text">
            {browserNote ??
              'Разрешение на уведомления в браузере отозвано. Включите переключатель снова, чтобы запросить его.'}
          </p>
        )}
        <ToggleRow
          id="notify-sound"
          label="Звук"
          hint="Короткий сигнал при новом уведомлении"
          checked={prefs.sound}
          disabled={save.isPending}
          onChange={(checked) => {
            if (checked) playNotificationSound();
            save.mutate({ sound: checked });
          }}
        />
      </div>
    </Card>
  );
}
