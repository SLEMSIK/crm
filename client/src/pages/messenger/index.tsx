import { useCallback, useEffect, useRef, useState, type TouchEvent } from 'react';
import { createPortal } from 'react-dom';
import { MessagesSquare } from 'lucide-react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { messageLink, type ChatDetail } from '@crm/shared';
import { EmptyState } from '@/components/ui/empty-state';
import { Skeleton } from '@/components/ui/skeleton';
import { ChatListPane } from '@/features/messenger/chat-list-pane';
import { ChatWindow } from '@/features/messenger/chat-window';
import { useChatDetail } from '@/features/messenger/hooks';
import { InfoPanel } from '@/features/messenger/info-panel';
import '@/features/messenger/messenger.css';
import { ThreadPanel } from '@/features/messenger/thread-panel';
import { useCurrentUser } from '@/hooks/useAuth';
import { useIsMobile, useMediaQuery } from '@/hooks/useMediaQuery';
import { cn } from '@/lib/utils';

type SidePanel = { kind: 'info' } | { kind: 'thread'; rootId: string } | null;

/** Высота видимой области: на телефоне уменьшается, когда открыта клавиатура. */
function useVisualViewport(): { height: number; top: number } | null {
  const [box, setBox] = useState<{ height: number; top: number } | null>(null);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const update = () => setBox({ height: viewport.height, top: viewport.offsetTop });
    update();
    viewport.addEventListener('resize', update);
    viewport.addEventListener('scroll', update);
    return () => {
      viewport.removeEventListener('resize', update);
      viewport.removeEventListener('scroll', update);
    };
  }, []);
  return box;
}

function ChatSkeleton() {
  return (
    <div className="flex h-full flex-col">
      <div className="flex h-14 items-center gap-3 border-b px-4">
        <Skeleton className="size-10 rounded-full" />
        <div className="flex flex-col gap-1.5">
          <Skeleton className="h-3.5 w-40" />
          <Skeleton className="h-3 w-24" />
        </div>
      </div>
      <div className="flex flex-1 flex-col justify-end gap-3 p-4">
        <Skeleton className="h-10 w-1/2 rounded-2xl" />
        <Skeleton className="h-14 w-2/3 self-end rounded-2xl" />
        <Skeleton className="h-10 w-2/5 rounded-2xl" />
      </div>
    </div>
  );
}

/** Экран телефона поверх приложения: выезжает справа, свайп от левого края — назад. */
function MobileScreen({
  children,
  onBack,
  level = 0,
}: {
  children: React.ReactNode;
  onBack: () => void;
  level?: number;
}) {
  const viewport = useVisualViewport();
  const start = useRef<{ x: number; y: number } | null>(null);
  const onTouchStart = (event: TouchEvent) => {
    const touch = event.touches[0];
    start.current = touch && touch.clientX < 28 ? { x: touch.clientX, y: touch.clientY } : null;
  };
  const onTouchEnd = (event: TouchEvent) => {
    const touch = event.changedTouches[0];
    const from = start.current;
    start.current = null;
    if (!touch || !from) return;
    if (touch.clientX - from.x > 70 && Math.abs(touch.clientY - from.y) < 60) onBack();
  };
  return createPortal(
    <div
      className="glass-strong fixed inset-x-0 flex flex-col rounded-none border-0 text-foreground animate-in slide-in-from-right duration-200"
      style={{
        top: viewport?.top ?? 0,
        height: viewport ? viewport.height : '100dvh',
        zIndex: 40 + level,
      }}
      onTouchStart={onTouchStart}
      onTouchEnd={onTouchEnd}
    >
      {children}
    </div>,
    document.body,
  );
}

export default function MessengerPage() {
  const { chatId = null } = useParams();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const user = useCurrentUser();
  const mobile = useIsMobile();
  const wide = useMediaQuery('(min-width: 1280px)');
  const [panel, setPanel] = useState<SidePanel>(null);

  const targetMessageId = searchParams.get('m');
  const detail = useChatDetail(chatId);
  const chat: ChatDetail | undefined = detail.data?.id === chatId ? detail.data : undefined;

  // Чат удалён или доступ потерян — возвращаемся к списку.
  useEffect(() => {
    if (chatId && detail.isError) {
      toast.error('Чат недоступен');
      void navigate('/messenger', { replace: true });
    }
  }, [chatId, detail.isError, navigate]);

  useEffect(() => setPanel(null), [chatId]);

  const openChat = useCallback(
    (id: string, messageId?: string) => void navigate(messageLink(id, messageId)),
    [navigate],
  );
  const clearTarget = useCallback(() => {
    setSearchParams(
      (current) => {
        const next = new URLSearchParams(current);
        next.delete('m');
        return next;
      },
      { replace: true },
    );
  }, [setSearchParams]);
  const back = useCallback(() => void navigate('/messenger'), [navigate]);
  const openThread = useCallback((rootId: string) => setPanel({ kind: 'thread', rootId }), []);
  const closePanel = useCallback(() => setPanel(null), []);
  const showMessage = useCallback(
    (messageId: string) => {
      if (chatId) void navigate(messageLink(chatId, messageId), { replace: true });
      if (!wide) setPanel(null);
    },
    [chatId, navigate, wide],
  );

  const windowNode = chat ? (
    <ChatWindow
      key={chat.id}
      chat={chat}
      meId={user.id}
      targetMessageId={targetMessageId}
      onTargetHandled={clearTarget}
      infoOpen={panel?.kind === 'info'}
      onToggleInfo={() =>
        setPanel((current) => (current?.kind === 'info' ? null : { kind: 'info' }))
      }
      onOpenThread={openThread}
      onBack={mobile ? back : undefined}
    />
  ) : chatId ? (
    <ChatSkeleton />
  ) : null;

  const panelNode =
    chat && panel ? (
      panel.kind === 'info' ? (
        <InfoPanel chat={chat} onClose={closePanel} onOpenMessage={showMessage} />
      ) : (
        <ThreadPanel
          key={panel.rootId}
          chat={chat}
          rootId={panel.rootId}
          meId={user.id}
          onClose={closePanel}
          onShowRoot={showMessage}
        />
      )
    ) : null;

  if (mobile) {
    return (
      <div className="-mx-4 -mb-24 -mt-5 h-[calc(100dvh-3.5rem-3.5rem-env(safe-area-inset-bottom))]">
        <ChatListPane activeChatId={chatId} onOpenChat={openChat} />
        {windowNode && <MobileScreen onBack={back}>{windowNode}</MobileScreen>}
        {panelNode && (
          <MobileScreen onBack={closePanel} level={1}>
            {panelNode}
          </MobileScreen>
        )}
      </div>
    );
  }

  return (
    <div className="flex h-[calc(100dvh-7rem)] min-h-[420px] gap-3">
      <aside className="glass flex w-[300px] shrink-0 flex-col overflow-hidden rounded-2xl lg:w-[340px]">
        <ChatListPane activeChatId={chatId} onOpenChat={openChat} />
      </aside>
      <div className="glass relative flex min-w-0 flex-1 overflow-hidden rounded-2xl">
        {windowNode ?? (
          <EmptyState
            icon={MessagesSquare}
            title="Выберите чат"
            description="Откройте переписку из списка слева или начните новую кнопкой «Создать»."
            className="m-auto"
          />
        )}
        {panelNode && (
          <aside
            className={cn(
              'flex min-h-0 flex-col border-l',
              wide
                ? 'w-[360px] shrink-0'
                : 'glass-strong absolute inset-y-0 right-0 z-20 w-[min(100%,380px)] rounded-none border-y-0 border-r-0 shadow-glass-lg',
            )}
          >
            {panelNode}
          </aside>
        )}
      </div>
    </div>
  );
}
