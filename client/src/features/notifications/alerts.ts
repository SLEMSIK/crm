import type { NotificationDto } from '@crm/shared';

type AudioContextCtor = typeof AudioContext;

let audioContext: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (audioContext) return audioContext;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor }).webkitAudioContext;
  if (!Ctor) return null;
  audioContext = new Ctor();
  return audioContext;
}

/** Короткий мягкий сигнал из двух нот — без звуковых файлов. */
export function playNotificationSound(): void {
  try {
    const context = getAudioContext();
    if (!context) return;
    // Браузер держит звук выключенным до первого действия пользователя на странице.
    if (context.state === 'suspended') void context.resume().catch(() => undefined);
    const start = context.currentTime;
    [880, 1174.66].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      const at = start + index * 0.12;
      oscillator.type = 'sine';
      oscillator.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.12, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.28);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(at);
      oscillator.stop(at + 0.3);
    });
  } catch {
    // Нет звука — не страшно: уведомление всё равно показано.
  }
}

export const browserNotificationsSupported = (): boolean => 'Notification' in window;

export function browserNotificationPermission(): NotificationPermission | 'unsupported' {
  return browserNotificationsSupported() ? Notification.permission : 'unsupported';
}

/** Системное уведомление браузера — только когда вкладка не на виду. */
export function showBrowserNotification(notification: NotificationDto, onClick: () => void): void {
  if (!browserNotificationsSupported() || Notification.permission !== 'granted') return;
  if (document.visibilityState === 'visible' && document.hasFocus()) return;
  try {
    const popup = new Notification(notification.title, {
      body: notification.body || undefined,
      // Повтор того же уведомления (группировка) заменяет прежнее, а не добавляет новое.
      tag: notification.id,
    });
    popup.onclick = () => {
      window.focus();
      popup.close();
      onClick();
    };
  } catch {
    // Некоторые браузеры разрешают уведомления только из service worker.
  }
}
