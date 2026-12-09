import { useEffect, useMemo, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { toast } from 'sonner';
import { CHAT_TYPE_LABELS, MESSENGER_LIMITS, type ChatDto } from '@crm/shared';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Modal } from '@/components/ui/modal';
import { Skeleton } from '@/components/ui/skeleton';
import { getErrorMessage } from '@/lib/errors';
import { cn } from '@/lib/utils';
import { messengerApi } from './api';
import { ChatAvatar } from './chat-avatar';
import { plural } from './format';
import { useChats } from './hooks';

export interface ForwardModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  messageIds: string[];
  /** Переслано — снять выделение. */
  onDone: () => void;
}

/** В чат можно пересылать, если текущий пользователь может в него писать. */
function canPostTo(chat: ChatDto): boolean {
  if (chat.type === 'direct') return chat.isSelf || chat.peer?.status === 'active';
  const admin = chat.myRole === 'owner' || chat.myRole === 'admin';
  if (chat.type === 'channel') return admin;
  if (chat.myRole === 'guest') return false;
  return chat.settings.whoCanPost === 'all' || admin;
}

/** Пересылка сообщений в один или несколько чатов. */
export function ForwardModal({ open, onOpenChange, messageIds, onDone }: ForwardModalProps) {
  const chats = useChats();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string[]>([]);

  useEffect(() => {
    if (open) {
      setSearch('');
      setSelected([]);
    }
  }, [open]);

  const options = useMemo(() => {
    const query = search.trim().toLowerCase();
    return (chats.data ?? [])
      .filter(canPostTo)
      .filter((chat) => !query || chat.title.toLowerCase().includes(query))
      .sort((a, b) => b.activityAt.localeCompare(a.activityAt));
  }, [chats.data, search]);

  const forward = useMutation({
    mutationFn: () => messengerApi.forward(messageIds, selected),
    onSuccess: () => {
      toast.success('Переслано');
      onDone();
      onOpenChange(false);
    },
    onError: (error) => toast.error(getErrorMessage(error, 'Не удалось переслать')),
  });

  const limit = MESSENGER_LIMITS.forwardChats;
  const toggle = (chatId: string) => {
    setSelected((current) => {
      if (current.includes(chatId)) return current.filter((id) => id !== chatId);
      if (current.length >= limit) {
        toast.error(`Можно выбрать не больше ${limit} чатов`);
        return current;
      }
      return [...current, chatId];
    });
  };

  const count = messageIds.length;

  return (
    <Modal
      open={open}
      onOpenChange={onOpenChange}
      title="Переслать"
      description={`${count} ${plural(count, ['сообщение', 'сообщения', 'сообщений'])}`}
      size="sm"
      footer={
        <>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Отмена
          </Button>
          <Button
            disabled={selected.length === 0 || count === 0}
            loading={forward.isPending}
            onClick={() => forward.mutate()}
          >
            Переслать{selected.length > 0 ? ` (${selected.length})` : ''}
          </Button>
        </>
      }
    >
      <Input
        type="search"
        autoFocus
        leftIcon={<Search aria-hidden />}
        placeholder="Найти чат"
        aria-label="Найти чат"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      <div className="mt-3 flex flex-col gap-0.5" role="listbox" aria-multiselectable>
        {chats.isPending ? (
          Array.from({ length: 5 }, (_, index) => (
            <div key={index} className="flex items-center gap-3 px-2 py-2">
              <Skeleton className="size-10 rounded-full" />
              <Skeleton className="h-4 w-40" />
            </div>
          ))
        ) : chats.isError ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            Не удалось загрузить чаты.{' '}
            <button
              type="button"
              className="text-accent-text hover:underline"
              onClick={() => void chats.refetch()}
            >
              Повторить
            </button>
          </p>
        ) : options.length === 0 ? (
          <p className="px-2 py-6 text-center text-sm text-muted-foreground">
            {search.trim() ? 'Ничего не нашли' : 'Нет чатов, куда можно переслать'}
          </p>
        ) : (
          options.map((chat) => {
            const checked = selected.includes(chat.id);
            return (
              <button
                key={chat.id}
                type="button"
                role="option"
                aria-selected={checked}
                onClick={() => toggle(chat.id)}
                className={cn(
                  'flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition',
                  checked ? 'bg-accent/15' : 'hover:bg-fill/15',
                )}
              >
                <ChatAvatar chat={chat} presence={false} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{chat.title}</span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {chat.isSelf ? 'Заметки для себя' : CHAT_TYPE_LABELS[chat.type]}
                  </span>
                </span>
                <Checkbox
                  checked={checked}
                  tabIndex={-1}
                  aria-hidden
                  className="pointer-events-none"
                />
              </button>
            );
          })
        )}
      </div>
    </Modal>
  );
}
