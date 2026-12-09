import { useCallback, useMemo, useState, type ReactNode, type RefObject } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import {
  messageLink,
  shortName,
  type ChatDetail,
  type MessageAttachment,
  type MessageRef,
} from '@crm/shared';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { getErrorMessage } from '@/lib/errors';
import { messengerApi, messengerKeys } from './api';
import type { ComposerHandle } from './composer';
import { applyUpdate, discardMessage, retryMessage } from './feeds';
import { messagePreviewText, plural } from './format';
import { ForwardModal } from './forward-modal';
import { MediaViewer } from './media-viewer';
import type { MessageFeedHandle } from './message-feed';
import type { MessageActions } from './message-item';
import {
  MessageMenu,
  ReactionPickerModal,
  ReadersModal,
  type MenuHandlers,
  type MenuState,
} from './message-menu';
import { feedKey, useMessengerStore, type ViewMessage } from './store';

interface Options {
  chat: ChatDetail;
  threadRootId: string | null;
  meId: string;
  feedRef: RefObject<MessageFeedHandle | null>;
  composerRef: RefObject<ComposerHandle | null>;
  onOpenThread: (rootId: string) => void;
}

const copy = async (text: string, done: string) => {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(done);
  } catch {
    toast.error('Не удалось скопировать');
  }
};

/** Действия с сообщениями ленты и всё, что они открывают: меню, окна, просмотр вложений. */
export function useMessageActions({
  chat,
  threadRootId,
  meId,
  feedRef,
  composerRef,
  onOpenThread,
}: Options) {
  const queryClient = useQueryClient();
  const [replyTo, setReplyTo] = useState<MessageRef | null>(null);
  const [editing, setEditing] = useState<ViewMessage | null>(null);
  const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(() => new Set());
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [readersFor, setReadersFor] = useState<string | null>(null);
  const [pickerFor, setPickerFor] = useState<ViewMessage | null>(null);
  const [forwardIds, setForwardIds] = useState<string[]>([]);
  const [deleteIds, setDeleteIds] = useState<string[]>([]);
  const [deleting, setDeleting] = useState(false);
  const [viewer, setViewer] = useState<{ items: MessageAttachment[]; index: number } | null>(null);

  const clearSelection = useCallback(() => setSelectedIds(new Set()), []);

  const react = useCallback((message: ViewMessage, emoji: string) => {
    void messengerApi
      .react(message.id, emoji)
      .then(applyUpdate)
      .catch((error: unknown) =>
        toast.error(getErrorMessage(error, 'Не удалось поставить реакцию')),
      );
  }, []);

  const reply = useCallback(
    (message: ViewMessage) => {
      setEditing(null);
      setReplyTo({
        id: message.id,
        seq: message.seq,
        kind: message.kind,
        authorId: message.author?.id ?? null,
        authorName: message.author ? shortName(message.author) : '',
        text: messagePreviewText(message),
        deleted: false,
      });
      composerRef.current?.focus();
    },
    [composerRef],
  );

  const toggleSelect = useCallback((message: ViewMessage) => {
    setSelectedIds((current) => {
      const next = new Set(current);
      if (next.has(message.id)) next.delete(message.id);
      else next.add(message.id);
      return next;
    });
  }, []);

  const actions: MessageActions = useMemo(
    () => ({
      openMenu: (message, x, y) => setMenu({ message, x, y }),
      react,
      pickReaction: setPickerFor,
      reply,
      openThread: (message) => onOpenThread(message.id),
      toggleSelect,
      retry: (message) => {
        if (message.clientId) retryMessage(chat.id, threadRootId, message.clientId);
      },
      discard: (message) => {
        if (message.clientId) discardMessage(chat.id, threadRootId, message.clientId);
      },
      openMedia: (items, index) => setViewer({ items, index }),
      jumpTo: (messageId) => feedRef.current?.jumpTo(messageId),
    }),
    [chat.id, feedRef, onOpenThread, react, reply, threadRootId, toggleSelect],
  );

  const menuHandlers: MenuHandlers = useMemo(
    () => ({
      react,
      pickReaction: setPickerFor,
      reply,
      openThread: (message) => onOpenThread(message.id),
      forward: (message) => setForwardIds([message.id]),
      copyText: (message) => void copy(message.text, 'Текст скопирован'),
      copyLink: (message) =>
        void copy(
          `${window.location.origin}${messageLink(chat.id, message.id)}`,
          'Ссылка скопирована',
        ),
      pin: (message, pinned) => {
        void messengerApi
          .pin(message.id, pinned)
          .then((updated) => {
            applyUpdate(updated);
            void queryClient.invalidateQueries({ queryKey: messengerKeys.pinned(chat.id) });
          })
          .catch((error: unknown) => toast.error(getErrorMessage(error, 'Не удалось закрепить')));
      },
      edit: (message) => {
        setReplyTo(null);
        setEditing(message);
        composerRef.current?.focus();
      },
      select: toggleSelect,
      readers: (message) => setReadersFor(message.id),
      remove: (message) => setDeleteIds([message.id]),
    }),
    [chat.id, composerRef, onOpenThread, queryClient, react, reply, toggleSelect],
  );

  /** Стрелка вверх в пустом поле: правка своего последнего сообщения. */
  const editLast = useCallback(() => {
    const items = useMessengerStore.getState().feeds[feedKey(chat.id, threadRootId)]?.items ?? [];
    for (let index = items.length - 1; index >= 0; index -= 1) {
      const item = items[index];
      if (
        item &&
        item.author?.id === meId &&
        !item.sendState &&
        !item.deleted &&
        item.kind === 'text' &&
        item.content &&
        !item.forwardedFrom
      ) {
        setReplyTo(null);
        setEditing(item);
        return;
      }
    }
  }, [chat.id, meId, threadRootId]);

  const confirmDelete = () => {
    setDeleting(true);
    void messengerApi
      .remove(deleteIds)
      .then(() => {
        setDeleteIds([]);
        clearSelection();
      })
      .catch((error: unknown) => toast.error(getErrorMessage(error, 'Не удалось удалить')))
      .finally(() => setDeleting(false));
  };

  /** Выбранные сообщения по порядку — для копирования и проверки прав на удаление. */
  const selectedMessages = () => {
    const items = useMessengerStore.getState().feeds[feedKey(chat.id, threadRootId)]?.items ?? [];
    return items.filter((item) => selectedIds.has(item.id));
  };

  const selection = {
    count: selectedIds.size,
    clear: clearSelection,
    forward: () => setForwardIds([...selectedIds]),
    copy: () =>
      void copy(
        selectedMessages()
          .map((item) => `${item.author ? shortName(item.author) : ''}: ${item.text}`.trim())
          .join('\n'),
        'Скопировано',
      ),
    canDelete: chat.can.manage || selectedMessages().every((item) => item.author?.id === meId),
    remove: () => setDeleteIds([...selectedIds]),
  };

  const overlays: ReactNode = (
    <>
      <MessageMenu
        state={menu}
        chat={chat}
        meId={meId}
        inThread={threadRootId !== null}
        onClose={() => setMenu(null)}
        handlers={menuHandlers}
      />
      <ReadersModal messageId={readersFor} onClose={() => setReadersFor(null)} />
      <ReactionPickerModal
        open={pickerFor !== null}
        onClose={() => setPickerFor(null)}
        onSelect={(emoji) => {
          if (pickerFor) react(pickerFor, emoji);
          setPickerFor(null);
        }}
      />
      <ForwardModal
        open={forwardIds.length > 0}
        onOpenChange={(open) => !open && setForwardIds([])}
        messageIds={forwardIds}
        onDone={clearSelection}
      />
      <ConfirmDialog
        open={deleteIds.length > 0}
        onOpenChange={(open) => !open && setDeleteIds([])}
        title={
          deleteIds.length > 1
            ? `Удалить ${deleteIds.length} ${plural(deleteIds.length, ['сообщение', 'сообщения', 'сообщений'])}?`
            : 'Удалить сообщение?'
        }
        description="Сообщение исчезнет у всех участников чата. Восстановить его не получится."
        confirmLabel="Удалить"
        destructive
        loading={deleting}
        onConfirm={confirmDelete}
      />
      {viewer && (
        <MediaViewer
          items={viewer.items}
          index={viewer.index}
          onIndexChange={(index) =>
            setViewer((current) => (current ? { ...current, index } : current))
          }
          onClose={() => setViewer(null)}
        />
      )}
    </>
  );

  return {
    actions,
    overlays,
    replyTo,
    cancelReply: useCallback(() => setReplyTo(null), []),
    editing,
    cancelEdit: useCallback(() => setEditing(null), []),
    editLast,
    selectedIds,
    selection,
    openMedia: actions.openMedia,
  };
}
