import { useEffect, useRef } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { io } from 'socket.io-client';
import { toast } from 'sonner';
import { useNavigate } from 'react-router-dom';
import { SOCKET_EVENTS, type NotificationDto, type UserDto } from '@crm/shared';
import { calendarKeys } from '@/api/calendar';
import { analyticsKeys, dashboardKeys } from '@/api/insights';
import { counterpartyKeys, paymentKeys } from '@/api/payments';
import { auditKeys, navKeys, notificationKeys, notificationsApi, settingsKeys } from '@/api/system';
import { taskKeys } from '@/api/tasks';
import { bindMessenger } from '@/features/messenger/realtime';
import { playNotificationSound, showBrowserNotification } from '@/features/notifications/alerts';
import { resetSession } from '@/lib/http';
import { queryKeys } from '@/lib/queryClient';
import { setSocket } from '@/lib/socket';

interface ForceLogoutPayload {
  reason?: string;
}

/** Подключение к Socket.io на время сессии пользователя. */
export function useSocket(userId: string | null): void {
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  // Сокет живёт всю сессию — навигация читается через ref, чтобы не переподключаться.
  const navigateRef = useRef(navigate);
  navigateRef.current = navigate;

  useEffect(() => {
    if (!userId) return;
    const socket = io({ path: '/socket.io', withCredentials: true });
    setSocket(socket);
    bindMessenger(socket, queryClient, userId, (to) => void navigateRef.current(to));

    socket.on(SOCKET_EVENTS.forceLogout, (payload?: ForceLogoutPayload) => {
      toast.error(payload?.reason || 'Доступ заблокирован');
      resetSession();
    });

    socket.on(SOCKET_EVENTS.userUpdated, () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.me });
    });

    // Сводка на главной собирается из задач, заявок, событий, уведомлений и учёта времени.
    const refreshDashboard = () => {
      void queryClient.invalidateQueries({ queryKey: dashboardKeys.all });
    };
    const refreshInsights = () => {
      refreshDashboard();
      void queryClient.invalidateQueries({ queryKey: analyticsKeys.all });
    };

    const refreshCounters = () => {
      refreshDashboard();
      void queryClient.invalidateQueries({ queryKey: notificationKeys.all });
      void queryClient.invalidateQueries({ queryKey: navKeys.counters });
    };

    socket.on(SOCKET_EVENTS.notification, (notification: NotificationDto) => {
      const open = () => {
        void notificationsApi
          .read(notification.id)
          .catch(() => undefined)
          .finally(refreshCounters);
        if (notification.link) void navigateRef.current(notification.link);
      };
      // Тот же id — сгруппированное уведомление: тост заменяется, а не добавляется.
      toast(notification.title, {
        id: notification.id,
        description: notification.body || undefined,
        action: notification.link ? { label: 'Открыть', onClick: open } : undefined,
      });
      const prefs = queryClient.getQueryData<UserDto | null>(queryKeys.me)?.notificationPrefs;
      if (prefs?.sound) playNotificationSound();
      if (prefs?.browser) showBrowserNotification(notification, open);
      refreshCounters();
    });

    // Уведомления прочитаны в другой вкладке или изменились счётчики разделов.
    socket.on(SOCKET_EVENTS.countersChanged, refreshCounters);

    // Администратор изменил настройки: интерфейс подхватывает их без перезагрузки.
    socket.on(SOCKET_EVENTS.settingsChanged, () => {
      void queryClient.invalidateQueries({ queryKey: settingsKeys.all });
      void queryClient.invalidateQueries({ queryKey: auditKeys.all });
    });

    // Задача изменилась у кого-то из участников: списки, счётчики и открытая карточка
    // перезапрашиваются — сервер сам отдаст только то, что пользователю видно.
    socket.on(SOCKET_EVENTS.taskChanged, () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      void queryClient.invalidateQueries({ queryKey: calendarKeys.tasksAll });
      void queryClient.invalidateQueries({ queryKey: navKeys.counters });
      refreshInsights();
    });

    // Событие календаря изменилось: перезапрашиваем сетку и открытую карточку.
    socket.on(SOCKET_EVENTS.eventChanged, () => {
      void queryClient.invalidateQueries({ queryKey: calendarKeys.eventsAll });
      refreshDashboard();
    });

    // Заявка на оплату изменилась: канбан, суммы колонок, таблицы, открытая карточка
    // и счётчики в справочнике контрагентов перезапрашиваются.
    socket.on(SOCKET_EVENTS.paymentChanged, () => {
      void queryClient.invalidateQueries({ queryKey: paymentKeys.all });
      void queryClient.invalidateQueries({ queryKey: counterpartyKeys.all });
      void queryClient.invalidateQueries({ queryKey: navKeys.counters });
      refreshInsights();
    });

    socket.on(SOCKET_EVENTS.timerChanged, () => {
      void queryClient.invalidateQueries({ queryKey: taskKeys.timer });
      void queryClient.invalidateQueries({ queryKey: taskKeys.all });
      refreshInsights();
    });

    return () => {
      setSocket(null);
      socket.disconnect();
    };
  }, [userId, queryClient]);
}
